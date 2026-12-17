import { reserve } from "./credits";
import { body, Failure, json, model, record, session, type Services } from "./shared";

const endpoint = "https://sub.omniai.cc/v1/responses";
const supported = new Set([
  "input",
  "tools",
  "tool_choice",
  "parallel_tool_calls",
  "instructions",
  "text",
  "reasoning",
  "stream",
  "include",
  "max_output_tokens",
  "truncation",
]);
const encoder = new TextEncoder();

export function prepare(input: Record<string, unknown>) {
  if (input.model !== model || (typeof input.input !== "string" && !Array.isArray(input.input)))
    throw new Failure(400, "unsupported_request");
  if (
    input.tools !== undefined &&
    (!Array.isArray(input.tools) ||
      input.tools.length > 256 ||
      input.tools.some((tool) => !record(tool) || tool.type !== "function"))
  )
    throw new Failure(400, "unsupported_tool");
  if (input.previous_response_id || input.conversation || input.background || input.prompt)
    throw new Failure(400, "unsupported_request");
  const max = input.max_output_tokens ?? 8192;
  if (typeof max !== "number" || !Number.isSafeInteger(max) || max < 16) throw new Failure(400, "invalid");
  const payload = Object.fromEntries(Object.entries(input).filter(([key]) => supported.has(key)));
  const items = Array.isArray(input.input) ? input.input : [];
  let image = false;
  let pieces = 0;
  for (const item of items) {
    if (
      !record(item) ||
      (item.type !== undefined &&
        !["message", "function_call", "function_call_output", "reasoning"].includes(String(item.type)))
    )
      throw new Failure(400, "unsupported_request");
    if (item.type === "reasoning" && !item.encrypted_content) throw new Failure(400, "unsupported_request");
    for (const parts of [item.content, item.output]) {
      if (!Array.isArray(parts)) continue;
      pieces += parts.length;
      for (const part of parts) {
        if (!record(part)) throw new Failure(400, "unsupported_request");
        if (
          part.type === "input_image" &&
          typeof part.image_url === "string" &&
          /^data:image\/(png|jpeg|gif|webp);base64,/.test(part.image_url) &&
          !part.file_id
        )
          image = true;
        else if (part.type !== "input_text" && part.type !== "output_text" && part.type !== "refusal")
          throw new Failure(400, "unsupported_request");
      }
    }
  }
  // Bound text by encoded bytes plus per-item framing. With images, reserve the entire input budget.
  const size = encoder.encode(JSON.stringify(payload)).length;
  const bound = image
    ? 200_000
    : Math.min(
        200_000,
        size + 512 + (items.length + pieces + (Array.isArray(input.tools) ? input.tools.length : 0)) * 32,
      );
  return { payload, inputBound: bound, maxOutput: Math.min(max, 32768) };
}

type Reservation = Awaited<ReturnType<typeof reserve>>;
async function settleEvents(stream: ReadableStream<Uint8Array>, reservation: Reservation) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const chunk = await reader.read();
      buffer += chunk.done ? decoder.decode() + "\n\n" : decoder.decode(chunk.value, { stream: true });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() ?? "";
      if (buffer.length > 8 * 1024 * 1024) break;
      for (const block of blocks) {
        const data = block
          .split(/\r?\n/)
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart())
          .join("\n");
        if (!data || data === "[DONE]" || !data.includes("response.")) continue;
        const event: unknown = JSON.parse(data);
        if (!record(event) || !record(event.response)) continue;
        if (
          event.type === "response.completed" ||
          event.type === "response.incomplete" ||
          event.type === "response.failed"
        ) {
          await reservation.settle(
            event.type === "response.completed" ? "completed" : "incomplete",
            event.response.usage,
          );
          return;
        }
      }
      if (chunk.done) break;
    }
    await reservation.settle("unconfirmed");
  } finally {
    void reader.cancel().catch(() => undefined);
  }
}

export async function generate(s: Services, request: Request) {
  const user = await session(s, request, "device");
  if (!s.env.PULSE_GATEWAY_KEY) throw new Failure(503, "configuration");
  const input = prepare(await body(request, 8 * 1024 * 1024));
  const reservation = await reserve(s, user.account_id, input.inputBound, input.maxOutput);
  const response = await s
    .send(endpoint, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(240_000),
      headers: {
        authorization: "Bearer " + s.env.PULSE_GATEWAY_KEY,
        "Content-Type": "application/json",
        accept: input.payload.stream === true ? "text/event-stream" : "application/json",
      },
      body: JSON.stringify({
        ...input.payload,
        model,
        store: false,
        max_output_tokens: reservation.maxOutput,
      }),
    })
    .catch(() => undefined);
  if (!response?.ok || !response.body) {
    await response?.body?.cancel().catch(() => undefined);
    await reservation.settle(response && !response.ok ? "rejected" : "unconfirmed");
    throw new Failure(response?.status === 400 ? 400 : 502, "generation_failed");
  }
  if (response.headers.get("content-type")?.includes("text/event-stream")) {
    // The independent reader keeps accounting alive when the caller stops reading early.
    const [client, meter] = response.body.tee();
    s.waitUntil(settleEvents(meter, reservation).catch(() => reservation.settle("unconfirmed")));
    return new Response(client, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store, no-transform",
      },
    });
  }
  const result: unknown = await response.json().catch(() => null);
  if (!record(result) || (result.status !== "completed" && result.status !== "incomplete")) {
    await reservation.settle("unconfirmed");
    throw new Failure(502, "generation_failed");
  }
  await reservation.settle(result.status, result.usage);
  return json(result);
}
