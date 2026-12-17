import snapshot from "@/data/releases.json";
import { changelog } from "@/lib/release-feed";

export const dynamic = "force-static";

export function GET() {
  return Response.json(changelog(snapshot));
}
