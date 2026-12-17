// Loopback only. This file and the simulated services never enter the website or Pages bundle.
import { resolve } from "node:path";
import { handle } from "../server/api";
import { fixture } from "./pulse-fixture.mjs";

const port = Number(process.env.PREVIEW_PORT ?? 4788);
const root = resolve(import.meta.dir, "../out");
if (!(await Bun.file(root + "/login.html").exists())) throw new Error("Run bun run build before previewing.");
const server = Bun.serve({ port, hostname: "127.0.0.1", fetch: serve });
export const origin = "http://127.0.0.1:" + server.port;
const services = fixture(origin);
const f = await services;
f.gateway((options) => {
  const input = JSON.parse(options.body);
  const part = { type: "output_text", text: "Pulse local preview is connected.", annotations: [] };
  const item = {
    type: "message",
    id: "msg_" + crypto.randomUUID(),
    role: "assistant",
    status: "completed",
    content: [part],
  };
  const response = {
    id: "resp_" + crypto.randomUUID(),
    created_at: Math.floor(Date.now() / 1000),
    object: "response",
    model: input.model,
    status: "completed",
    output: [item],
    usage: {
      input_tokens: 1850,
      input_tokens_details: { cached_tokens: 100 },
      output_tokens: 12,
      total_tokens: 1862,
    },
  };
  if (!input.stream) return Response.json(response);
  const ref = { item_id: item.id, output_index: 0, content_index: 0 };
  const events = [
    { type: "response.created", response: { ...response, status: "in_progress", output: [], usage: null } },
    {
      type: "response.output_item.added",
      output_index: 0,
      item: { ...item, status: "in_progress", content: [] },
    },
    { type: "response.content_part.added", ...ref, part: { ...part, text: "" } },
    { type: "response.output_text.delta", ...ref, delta: part.text },
    { type: "response.output_text.done", ...ref, text: part.text },
    { type: "response.content_part.done", ...ref, part },
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response },
  ];
  return new Response(
    events
      .map(
        (event, sequence_number) =>
          "event: " + event.type + "\ndata: " + JSON.stringify({ ...event, sequence_number }) + "\n\n",
      )
      .join(""),
    { headers: { "Content-Type": "text/event-stream" } },
  );
});

async function serve(request) {
  const url = new URL(request.url);
  if (url.origin !== origin) return new Response(null, { status: 403 });
  if (url.pathname.startsWith("/api/")) {
    const f = await services;
    const response = await handle({ ...f.services, now: Date.now() }, request);
    if (url.pathname === "/api/email/send" && response.ok) {
      const mail = (await response.clone().json()).email;
      return Response.json(
        { sent: true, email: mail, previewCode: f.inbox.get(mail) },
        { headers: response.headers },
      );
    }
    f.calls.length = 0;
    return response;
  }
  const name = resolve(root, "." + decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname));
  if (!name.startsWith(root + "/")) return new Response(null, { status: 403 });
  const file = Bun.file((await Bun.file(name + ".html").exists()) ? name + ".html" : name);
  return (await file.exists()) ? new Response(file) : new Response("Not found", { status: 404 });
}
console.log("Local preview with simulated email codes and Pulse responses at " + origin + "/login");
