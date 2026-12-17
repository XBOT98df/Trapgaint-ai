import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DOC_ENTRIES } from "@/data/trapgaint";
import { DocView } from "@/components/DocView";
import { buildBreadcrumbJsonLd, buildPageMetadata, SITE_URL } from "@/lib/seo";

export function generateStaticParams() {
  return DOC_ENTRIES.map((doc) => ({ slug: [doc.slug] }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string[] }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const key = slug.join("/");
  const entry = DOC_ENTRIES.find((d) => d.slug === key);
  if (!entry) {
    return buildPageMetadata({
      title: "Documentation",
      description: "TrapGaint documentation guides.",
      path: "/docs",
      ogImage: "/og/docs.png",
    });
  }
  return buildPageMetadata({
    title: `${entry.title} — Docs`,
    description: entry.summary,
    path: `/docs/${entry.slug}`,
    ogImage: "/og/docs.png",
    type: "article",
  });
}

export default async function DocDetailPage({
  params,
}: {
  params: Promise<{ slug: string[] }>;
}) {
  const { slug } = await params;
  const key = slug.join("/");
  const entry = DOC_ENTRIES.find((d) => d.slug === key);
  if (!entry) notFound();

  const breadcrumbJsonLd = buildBreadcrumbJsonLd([
    { name: "Home", path: "/" },
    { name: "Docs", path: "/docs" },
    { name: entry.title, path: `/docs/${entry.slug}` },
  ]);
  const articleJsonLd = {
    "@context": "https://schema.org",
    "@type": "TechArticle",
    headline: entry.title,
    description: entry.summary,
    url: `${SITE_URL}/docs/${entry.slug}`,
    articleSection: entry.category,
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
