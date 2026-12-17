import { installers, type Release } from "./releases";

const repository = "XBOT98df/Trapgaint-updates";
const source = `https://api.github.com/repos/${repository}/releases`;
const headers = { Accept: "application/vnd.github+json", "User-Agent": "TrapGaint-Changelog" };

export async function publishedReleases(get = fetch) {
  const releases = new Map<string, Release>();
  const signal = AbortSignal.timeout(12000);
  for (let page = 1; ; page++) {
    const response = await get(`${source}?per_page=100&page=${page}`, { headers, signal });
    if (!response.ok) throw new Error(`Release feed returned ${response.status}`);
    const rows: unknown = await response.json();
    if (!Array.isArray(rows)) throw new Error("Invalid release feed");
    for (const row of rows) {
      const release = parseRelease(row);
      if (release) releases.set(release.tag, release);
    }
    if (!response.headers.get("link")?.includes('rel="next"')) break;
  }
  if (!releases.size) throw new Error("No published releases");
  return Array.from(releases.values()).sort((a, b) => Date.parse(b.published) - Date.parse(a.published));
}

function parseRelease(value: unknown): Release | undefined {
  if (!record(value) || value.draft || typeof value.tag_name !== "string") return;
  if (!/^[A-Za-z0-9][A-Za-z0-9._+-]*$/.test(value.tag_name) || value.tag_name === "latest") return;
  if (typeof value.published_at !== "string" || !Number.isFinite(Date.parse(value.published_at))) return;
  const assets = Array.isArray(value.assets) ? value.assets.filter(record) : [];
  const files = Object.keys(installers).filter((file) =>
    assets.some((asset) => asset.name === file && asset.state === "uploaded" && Number(asset.size) > 0),
  );
  const title = typeof value.name === "string" && value.name.trim();
  const notes = typeof value.body === "string" && value.body.trim();
  return {
    tag: value.tag_name,
    title: title || `TrapGaint ${value.tag_name}`,
    published: value.published_at,
    notes: notes || "No release notes were published for this version.",
    prerelease: value.prerelease === true,
    files,
  };
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function installerSource(tag: string, file: string) {
  const version = `download/${encodeURIComponent(tag)}`;
  return `https://github.com/${repository}/releases/${version}/${encodeURIComponent(file)}`;
}
