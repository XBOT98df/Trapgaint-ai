import snapshot from "@/data/releases.json";
import { rss } from "@/lib/release-feed";

export const dynamic = "force-static";

export function GET() {
  return new Response(rss(snapshot), {
    headers: { "Content-Type": "application/rss+xml; charset=utf-8" },
  });
}
