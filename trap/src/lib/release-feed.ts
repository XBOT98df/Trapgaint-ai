import { releaseLink, type Release } from "./releases";
import { SITE_URL } from "./seo";

export function changelog(releases: Release[]) {
  return {
    releases: releases.map((release) => ({
      ...release,
      // Installed desktop clients read these groups for the What's New dialog.
      highlights: release.prerelease
        ? []
        : [
            {
              source: "desktop",
              items: [{ title: release.title, description: release.notes }],
            },
          ],
    })),
  };
}

export function rss(releases: Release[]) {
  const items = releases.map((release) => {
    const link = SITE_URL + releaseLink(release.tag);
    return `<item>
      <title>${escapeXml(release.title)}</title>
      <link>${link}</link>
      <guid isPermaLink="true">${link}</guid>
      <pubDate>${new Date(release.published).toUTCString()}</pubDate>
      <description>${escapeXml(release.notes)}</description>
    </item>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>TrapGaint Releases</title>
    <link>${SITE_URL}/changelog</link>
    <description>TrapGaint updates for desktop and Android.</description>
    <language>en-US</language>
    <atom:link href="${SITE_URL}/feed.xml" rel="self" type="application/rss+xml"/>
    ${items.join("\n    ")}
  </channel>
</rss>`;
}

function escapeXml(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
