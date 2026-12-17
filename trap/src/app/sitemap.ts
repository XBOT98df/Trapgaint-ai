import type { MetadataRoute } from "next";
import { DOC_ENTRIES } from "@/data/trapgaint";
import { SITE_URL, toCanonicalUrl } from "@/lib/seo";

export const dynamic = "force-static";

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date("2026-12-13T00:00:00Z");

  const corePages: Array<{
    path: string;
    changeFrequency: MetadataRoute.Sitemap[number]["changeFrequency"];
    priority: number;
  }> = [
    { path: "/", changeFrequency: "daily", priority: 1.0 },
    { path: "/desktop", changeFrequency: "weekly", priority: 0.95 },
    { path: "/download", changeFrequency: "weekly", priority: 0.95 },
    { path: "/plugins", changeFrequency: "weekly", priority: 0.9 },
    { path: "/pricing", changeFrequency: "weekly", priority: 0.9 },
    { path: "/automations", changeFrequency: "weekly", priority: 0.85 },
    { path: "/enterprise", changeFrequency: "monthly", priority: 0.85 },
    { path: "/ide", changeFrequency: "monthly", priority: 0.8 },
    { path: "/docs", changeFrequency: "weekly", priority: 0.9 },
    { path: "/community", changeFrequency: "weekly", priority: 0.85 },
    { path: "/changelog", changeFrequency: "weekly", priority: 0.8 },
    { path: "/security", changeFrequency: "monthly", priority: 0.65 },
    { path: "/privacy", changeFrequency: "yearly", priority: 0.4 },
    { path: "/terms", changeFrequency: "yearly", priority: 0.4 },
    { path: "/legal", changeFrequency: "yearly", priority: 0.4 },
  ];

  const docPages = DOC_ENTRIES.map((doc) => ({
    url: `${SITE_URL}/docs/${doc.slug}`,
    lastModified,
    changeFrequency: "weekly" as const,
    priority: 0.8,
  }));

  return [
    ...corePages.map((page) => ({
      url: toCanonicalUrl(page.path),
      lastModified,
      changeFrequency: page.changeFrequency,
      priority: page.priority,
    })),
    ...docPages,
  ];
}
