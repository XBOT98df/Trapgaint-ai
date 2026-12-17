import { expect, test } from "bun:test";
import { changelog, rss } from "../src/lib/release-feed";
import { publishedReleases } from "../src/lib/release-source";
import { currentRelease, installerLink, releaseLink } from "../src/lib/releases";

const apk = "trapgaint-android-arm64.apk";
const exe = "trapgaint-desktop-win-x64.exe";
const uploaded = { name: apk, state: "uploaded", size: 123 };
const stable = { tag_name: "v1.0.0", published_at: "2026-09-12T08:00:00Z", assets: [uploaded] };

test("release history follows pagination, merges overlapping pages and sorts by publication", async () => {
  const update = { ...stable, tag_name: "v1.1.0", published_at: "2026-09-13T08:00:00Z" };
  const releases = await publishedReleases(async (url) => {
    const page = new URL(url).searchParams.get("page");
    if (page === "1") {
      return Response.json([stable], { headers: { Link: '<https://api.github.com/?page=2>; rel="next"' } });
    }
    expect(page).toBe("2");
    return Response.json([stable, update]);
  });
  expect(releases.map((item) => item.tag)).toEqual(["v1.1.0", "v1.0.0"]);
});

test("only published entries and complete, recognized installers are listed", async () => {
  const releases = await publishedReleases(async () =>
    Response.json([
      null,
      { ...stable, draft: true, tag_name: "v2.0.0" },
      { ...stable, tag_name: "latest" },
      { ...stable, tag_name: "feature/test" },
      { ...stable, tag_name: "unknown", published_at: null },
      {
        ...stable,
        assets: [
          uploaded,
          { ...uploaded, name: exe, state: "starter" },
          { ...uploaded, name: exe, size: 0 },
          { ...uploaded, name: "release.txt" },
        ],
      },
    ]),
  );
  expect(releases).toHaveLength(1);
  expect(releases[0].tag).toBe("v1.0.0");
  expect(releases[0].files).toEqual([apk]);
});

test("the latest stable installer is selected separately for each platform", async () => {
  const releases = await publishedReleases(async () =>
    Response.json([
      { ...stable, tag_name: "v2.0.0-beta", published_at: "2026-09-14T08:00:00Z", prerelease: true },
      { ...stable, tag_name: "v1.1.0", published_at: "2026-09-13T08:00:00Z", assets: [{ ...uploaded, name: exe }] },
      stable,
    ]),
  );
  expect(releases[0].prerelease).toBe(true);
  expect(changelog(releases).releases[0].highlights).toEqual([]);
  expect(currentRelease(releases)?.tag).toBe("v1.1.0");
  expect(currentRelease(releases, exe)?.tag).toBe("v1.1.0");
  expect(currentRelease(releases, apk)?.tag).toBe("v1.0.0");
  expect(currentRelease(releases, "missing.dmg")).toBeUndefined();
});

test("release links, RSS and desktop highlights refer to the same published version", async () => {
  const title = "Build & Plan";
  const description = "Show <details> & more";
  const releases = await publishedReleases(async () =>
    Response.json([{ ...stable, tag_name: "v1.0.0+3", name: title, body: description }]),
  );
  expect(releaseLink(releases[0].tag)).toBe("/changelog#v1.0.0%2B3");
  expect(installerLink(apk)).toBe(`/download/latest/${apk}`);
  expect(installerLink(apk, releases[0].tag)).toBe(`/download/v1.0.0%2B3/${apk}`);
  expect(changelog(releases).releases[0].highlights).toEqual([{ source: "desktop", items: [{ title, description }] }]);
  const xml = rss(releases);
  expect(xml).toContain("<link>https://trapgaint.bond/changelog#v1.0.0%2B3</link>");
  expect(xml).toContain("<title>Build &amp; Plan</title>");
  expect(xml).toContain("<description>Show &lt;details&gt; &amp; more</description>");
});
