import { handle } from "../../server/api";
import type { Env } from "../../server/shared";

export function onRequest(context: {
  request: Request;
  env: Env;
  waitUntil: (work: Promise<unknown>) => void;
}) {
  return handle(
    {
      env: context.env,
      origin: context.env.SITE_ORIGIN ?? "https://trapgaint.bond",
      now: Date.now(),
      send: fetch,
      waitUntil: (work) => context.waitUntil(work),
    },
    context.request,
  );
}
