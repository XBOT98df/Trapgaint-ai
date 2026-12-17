import type { Metadata } from "next";

export const SITE_URL = "https://trapgaint.bond";
export const SITE_NAME = "TrapGaint";
export const DEFAULT_TITLE = "TrapGaint — AI Coding Harness for Desktop and Android";
export const DEFAULT_DESCRIPTION =
  "Plan and build in a coding workbench for Windows, macOS Apple silicon, and Android. Connect a model provider, use workspace tools, and extend TrapGaint with MCP, skills, plugins, rules, and commands.";

export const DEFAULT_KEYWORDS = [
  "TrapGaint",
  "TrapGaint Desktop",
  "AI coding agent",
  "coding agent harness",
  "AI software engineering",
  "MCP server client",
  "Agent Skills SKILL.md",
  "Android coding agent app",
  "MCP coding assistant",
  "multi-provider AI desktop app",
];

export function toCanonicalPath(path: string): string {
  if (!path || path === "/") return "/";
  const normalized = path.startsWith("/") ? path : `/${path}`;
  return normalized.replace(/\/+$/, "");
}

export function toCanonicalUrl(path: string): string {
  const canonicalPath = toCanonicalPath(path);
  return canonicalPath === "/" ? SITE_URL : `${SITE_URL}${canonicalPath}`;
}

export interface PageSeoInput {
  title: string;
  description: string;
  path: string;
  ogImage?: string;
  ogAlt?: string;
  keywords?: string[];
  type?: "website" | "article";
  absoluteTitle?: boolean;
}

export function buildPageMetadata({
  title,
  description,
  path,
  ogImage = "/og/default.png",
  ogAlt,
  keywords = [],
  type = "website",
  absoluteTitle = false,
}: PageSeoInput): Metadata {
  const canonicalPath = toCanonicalPath(path);
  const canonicalUrl = toCanonicalUrl(canonicalPath);
  const fullTitle = absoluteTitle ? title : `${title} | ${SITE_NAME}`;
  const resolvedAlt = ogAlt ?? fullTitle;

  return {
    title: absoluteTitle ? { absolute: title } : title,
    description,
    keywords: Array.from(new Set([...DEFAULT_KEYWORDS, ...keywords])),
    alternates: {
      canonical: canonicalUrl,
    },
    openGraph: {
      type,
      locale: "en_US",
      siteName: SITE_NAME,
      title: fullTitle,
      description,
      url: canonicalUrl,
      images: [
        {
          url: ogImage,
          width: 1200,
          height: 630,
          alt: resolvedAlt,
          type: "image/png",
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: fullTitle,
      description,
      images: [{ url: ogImage, alt: resolvedAlt }],
    },
    robots: {
      index: true,
      follow: true,
      googleBot: {
        index: true,
        follow: true,
        "max-video-preview": -1,
        "max-image-preview": "large",
        "max-snippet": -1,
      },
    },
  };
}

export function buildBreadcrumbJsonLd(items: Array<{ name: string; path: string }>) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, idx) => ({
      "@type": "ListItem",
      position: idx + 1,
      name: item.name,
      item: toCanonicalUrl(item.path),
    })),
  };
}

export const SITE_GRAPH_JSON_LD = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": `${SITE_URL}/#organization`,
      name: SITE_NAME,
      url: SITE_URL,
      sameAs: ["https://discord.gg/CHgQuTHET8"],
      logo: {
        "@type": "ImageObject",
        url: `${SITE_URL}/brand/trapgaint-icon-512.png`,
        width: 512,
        height: 512,
      },
    },
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      url: SITE_URL,
      name: SITE_NAME,
      description: DEFAULT_DESCRIPTION,
      publisher: { "@id": `${SITE_URL}/#organization` },
      inLanguage: "en-US",
    },
    {
      "@type": ["SoftwareApplication", "Product"],
      "@id": `${SITE_URL}/#software`,
      name: SITE_NAME,
      operatingSystem: "macOS, Windows, Android",
      applicationCategory: "DeveloperApplication",
      applicationSubCategory: "AI Coding Agent",
      url: `${SITE_URL}/desktop`,
      downloadUrl: `${SITE_URL}/download`,
      installUrl: `${SITE_URL}/download`,
      image: `${SITE_URL}/og/default.png`,
      screenshot: `${SITE_URL}/screenshots/screen-home.png`,
      description: DEFAULT_DESCRIPTION,
      softwareHelp: {
        "@type": "CreativeWork",
        url: `${SITE_URL}/docs`,
      },
      featureList: [
        "Build and Plan coding agents",
        "Workspace files and terminal tools",
        "Connect a supported model provider",
        "Extend workflows with MCP servers, skills, plugins, rules, and commands",
        "Desktop builds for macOS Apple silicon and Windows x64",
        "Android app for arm64 devices",
      ],
      brand: { "@id": `${SITE_URL}/#organization` },
      publisher: { "@id": `${SITE_URL}/#organization` },
    },
    {
      "@type": "ItemList",
      "@id": `${SITE_URL}/#site-navigation`,
      itemListOrder: "https://schema.org/ItemListOrderAscending",
      itemListElement: [
        {
          "@type": "SiteNavigationElement",
          position: 1,
          name: "Desktop App",
          description:
            "TrapGaint Desktop workbench for macOS and Windows with Build & Plan modes and real workspace previews.",
          url: `${SITE_URL}/desktop`,
        },
        {
          "@type": "SiteNavigationElement",
          position: 2,
          name: "Customize & Plugins",
          description:
            "Install SKILL.md workflows, specialized subagents, MCP servers, and community plugins inside TrapGaint.",
          url: `${SITE_URL}/plugins`,
        },
        {
          "@type": "SiteNavigationElement",
          position: 3,
          name: "Automations",
          description:
            "Use commands, skills, and plugin hooks for repeatable work, and learn when experimental local schedules run.",
          url: `${SITE_URL}/automations`,
        },
        {
          "@type": "SiteNavigationElement",
          position: 4,
          name: "Model costs",
          description:
            "Product setup and provider requirements for TrapGaint Desktop and Android.",
          url: `${SITE_URL}/pricing`,
        },
        {
          "@type": "SiteNavigationElement",
          position: 5,
          name: "Documentation",
          description:
            "Architecture guides for Session Runtime, Agents, Providers, MCP servers, Skills, Plugins, and SDK automation.",
          url: `${SITE_URL}/docs`,
        },
        {
          "@type": "SiteNavigationElement",
          position: 6,
          name: "Download",
          description:
            "Download TrapGaint Desktop for macOS Apple silicon and Windows x64, or install the Android arm64 app.",
          url: `${SITE_URL}/download`,
        },
      ],
    },
  ],
};
