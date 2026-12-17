import snapshot from "../src/data/releases.json";
import { changelog, rss } from "../src/lib/release-feed";
import { installerSource, publishedReleases } from "../src/lib/release-source";
import { currentRelease, installers, type Release } from "../src/lib/releases";

type PagesContext = {
  request: Request;
  next: () => Promise<Response>;
  waitUntil: (task: Promise<unknown>) => void;
};

export async function onRequest(context: PagesContext) {
  const request = context.request;
  const path = new URL(request.url).pathname;
  // Search Console needs an exact 200 instead of Pages' extensionless redirect.
  if (path === "/google5f279ac28f220307.html") {
    return new Response("google-site-verification: google5f279ac28f220307.html", {
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=300" },
    });
  }

  const download = path.match(/^\/download\/([^/]+)\/([^/]+)$/);
  if (!download && path !== "/changelog.json" && path !== "/feed.xml") return context.next();
  if (download && !Object.hasOwn(installers, download[2])) return new Response(null, { status: 404 });
  const headers = new Headers({
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Accept, Cache-Control, Pragma, Range, If-Range",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405, headers });

  const history = await getHistory(context);
  headers.set("X-Release-Source", history.source);
  if (download) {
    const file = download[2];
    const release =
      download[1] === "latest"
        ? currentRelease(history.releases, file)
        : history.releases.find((item) => encodeURIComponent(item.tag) === download[1] && item.files.includes(file));
    if (!release) return new Response("Installer unavailable for this version.", { status: 404, headers });
    return streamInstaller(request, headers, release.tag, file);
  }

  const xml = path === "/feed.xml";
  headers.set("Content-Type", xml ? "application/rss+xml; charset=utf-8" : "application/json; charset=utf-8");
  const body = xml ? rss(history.releases) : JSON.stringify(changelog(history.releases));
  return new Response(request.method === "HEAD" ? null : body, { headers });
}

async function getHistory(context: PagesContext) {
  // Keep the last successful result for outages, but recheck every three minutes.
  const key = new URL("/internal/release-history", context.request.url).href;
  const cache = await caches.open("trapgaint-releases-v1").catch(() => undefined);
  const cached = await cache?.match(key).catch(() => undefined);
  const previous: { checked: number; releases: Release[] } | undefined = await cached?.json();
  if (previous && Date.now() - previous.checked < 180_000) return { source: "cache", releases: previous.releases };
  const releases = await publishedReleases().catch((error) => {
    console.warn("Release refresh failed", error);
    // A cold region has no recent copy to serve if its first request fails.
    if (previous || error?.name === "TimeoutError") return;
    return publishedReleases().catch(() => undefined);
  });
  if (!releases) return { source: previous ? "stale" : "snapshot", releases: previous?.releases ?? snapshot };
  if (cache) {
    const entry = Response.json(
      { checked: Date.now(), releases },
      { headers: { "Cache-Control": "public, max-age=86400" } },
    );
    context.waitUntil(cache.put(key, entry).catch((error) => console.warn("Release cache failed", error)));
  }
  return { source: "live", releases };
}

async function streamInstaller(request: Request, headers: Headers, tag: string, file: string) {
  // Follow asset redirects here so the browser stays on TrapGaint, including on Android.
  const upstream = new Headers({ "User-Agent": "TrapGaint-Downloads" });
  for (const key of ["Range", "If-Range"]) {
    const value = request.headers.get(key);
    if (value) upstream.set(key, value);
  }
  const asset = await fetch(installerSource(tag, file), {
    method: request.method,
    headers: upstream,
    redirect: "follow",
  }).catch(() => undefined);
  if (!asset || (!asset.ok && asset.status !== 416)) {
    return new Response("Download unavailable. Please try again shortly.", { status: 502, headers });
  }
  for (const key of ["Content-Length", "Content-Range", "Accept-Ranges", "ETag", "Last-Modified"]) {
    const value = asset.headers.get(key);
    if (value) headers.set(key, value);
  }
  headers.set("X-Release-Tag", tag);
  if (asset.status === 416) return new Response(null, { status: 416, headers });
  headers.set(
    "Content-Type",
    file.endsWith(".apk") ? "application/vnd.android.package-archive" : "application/octet-stream",
  );
  headers.set("Content-Disposition", `attachment; filename="${file}"`);
  return new Response(asset.body, { status: asset.status, headers });
}
