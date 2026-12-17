import type { Metadata } from "next";
import { DOC_ENTRIES } from "@/data/trapgaint";
import { DocView } from "@/components/DocView";
import { buildBreadcrumbJsonLd, buildPageMetadata, SITE_URL } from "@/lib/seo";

export const metadata: Metadata = buildPageMetadata({
  title: "Documentation",
  description:
    "Install TrapGaint for desktop and Android, create workspace sessions, configure agents and permissions, and learn about providers, MCP servers, plugins, Skills, themes, commands, and the TypeScript client.",
  path: "/docs",
  ogImage: "/og/docs.png",
  type: "article",
});

export default function DocsHomePage() {
  const entry = DOC_ENTRIES[0];
  const breadcrumbJsonLd = buildBreadcrumbJsonLd([
    { name: "Home", path: "/" },
    { name: "Docs", path: "/docs" },
  ]);
  const articleJsonLd = {
    "@context": "https://schema.org",
    "@type": "TechArticle",
    headline: entry.title,
    description: entry.summary,
    url: `${SITE_URL}/docs`,
    author: { "@type": "Organization", name: "TrapGaint" },
    publisher: { "@type": "Organization", name: "TrapGaint" },
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(articleJsonLd) }}
      />
      <DocView entry={entry} />
    </>
  );
}
