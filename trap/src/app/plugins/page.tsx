import type { Metadata } from "next";
import { PluginsCatalogClient } from "@/components/PluginsCatalogClient";
import { buildBreadcrumbJsonLd, buildPageMetadata } from "@/lib/seo";

export const metadata: Metadata = buildPageMetadata({
  title: "Plugins, MCP Servers & Skills",
  description:
    "Browse examples for project commands, skills, agent definitions, MCP connections, and locally loaded plugins. Review the code and service permissions before use.",
  path: "/plugins",
  ogImage: "/og/plugins.png",
  keywords: [
    "TrapGaint plugins",
    "MCP server integration",
    "SKILL.md agent skills",
    "custom subagents",
    "AI coding hooks",
  ],
});

export default function PluginsPage() {
  const breadcrumbJsonLd = buildBreadcrumbJsonLd([
    { name: "Home", path: "/" },
    { name: "Plugins & Customize", path: "/plugins" },
  ]);

  return (
    <div className="py-20 sm:py-28">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd) }}
      />
      <div className="tg-container">
        <div className="max-w-[560px] mb-14">
          <h1 className="tg-h1 text-[var(--fg-primary)] mb-4">Plugins &amp; Customize</h1>
          <p className="text-[17px] leading-[1.55] text-[var(--fg-secondary)]">
            Extend a project with files TrapGaint reads from its configuration directories. The examples are starting points. Replace example addresses and review each extension before enabling it.
          </p>
        </div>

        <PluginsCatalogClient />

      </div>
    </div>
  );
}
