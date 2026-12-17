import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { buildBreadcrumbJsonLd, buildPageMetadata } from "@/lib/seo";

export const metadata: Metadata = buildPageMetadata({
  title: "Security and permissions",
  description:
    "Understand TrapGaint's agent permissions, plan mode, connected providers, and project configuration before running tools.",
  path: "/security",
  keywords: ["TrapGaint security", "agent permissions", "coding agent security"],
});

export default function SecurityPage() {
  const breadcrumbJsonLd = buildBreadcrumbJsonLd([
    { name: "Home", path: "/" },
    { name: "Security", path: "/security" },
  ]);

  return (
    <div className="py-16 sm:py-24">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd) }}
      />
      <div className="tg-container max-w-[780px] space-y-8">
        <div>
          <div className="text-[12px] font-mono uppercase tracking-[0.06em] text-[var(--fg-muted)] mb-3">
            Permissions &amp; data
          </div>
          <h1 className="tg-h1 text-[var(--fg-primary)] mb-4">Understand what the agent can do.</h1>
          <p className="text-[17px] leading-[1.6] text-[var(--fg-secondary)]">
            Review the configured permissions, connected model provider, plugins, and MCP servers
            before working in a project. Your setup determines which tools the agent can use and
            which provider receives your prompts.
          </p>
        </div>

        <section className="tg-card p-6 space-y-4">
          <h2 className="tg-h3 text-[var(--fg-primary)]">Plan mode limits edits</h2>
          <p className="text-[14.5px] leading-[1.65] text-[var(--fg-secondary)]">
            The built-in Plan agent denies file edits except for plan files in its allowed locations.
            Permission rules from your configuration are also applied. Check the effective settings
            before relying on a mode for a particular workflow.
          </p>
        </section>

        <section className="tg-card p-6 space-y-4">
          <h2 className="tg-h3 text-[var(--fg-primary)]">Permissions are configurable</h2>
          <p className="text-[14.5px] leading-[1.65] text-[var(--fg-secondary)]">
            Review the project and user configuration for tool permissions such as <code className="font-mono">edit</code>,
            <code className="font-mono">bash</code>, and MCP actions. Rules can allow, deny, or ask
            for approval. Only grant access to directories, tools, and servers you trust.
          </p>
        </section>

        <section className="tg-card p-6 space-y-4">
          <h2 className="tg-h3 text-[var(--fg-primary)]">Connected services receive data</h2>
          <p className="text-[14.5px] leading-[1.65] text-[var(--fg-secondary)]">
            Prompts and selected project context are sent to the model provider you connect. MCP
            servers and plugins can access data or tools according to their configuration. Review
            their behavior and remove secrets from prompts and shared project files.
          </p>
        </section>

        <div className="flex flex-wrap gap-3">
          <Link href="/docs/agents" className="tg-btn-secondary">
            Agent permissions <ArrowRight className="w-3.5 h-3.5" />
          </Link>
          <Link href="/docs/mcp-servers" className="tg-btn-secondary">
            MCP server setup <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>
    </div>
  );
}
