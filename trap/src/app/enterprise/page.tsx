import type { Metadata } from "next";
import Link from "next/link";
import { Shield, BookOpen, Layers, ArrowRight } from "lucide-react";

import { buildBreadcrumbJsonLd, buildPageMetadata } from "@/lib/seo";

export const metadata: Metadata = buildPageMetadata({
  title: "TrapGaint for teams",
  description:
    "Share project instructions, permission settings, and reusable workflows with your team using files in your repository.",
  path: "/enterprise",
});

const PILLARS = [
  {
    title: "Project instructions",
    body: "Add AGENTS.md at the repository root. Explain the project layout, how to run tests, and which files need special care.",
    Icon: BookOpen,
    href: "/docs/rules",
  },
  {
    title: "Tool permissions",
    body: "Review the permission settings in trapgaint.jsonc together. Decide which actions need approval and keep provider keys out of version control.",
    Icon: Shield,
    href: "/security",
  },
  {
    title: "Shared skills",
    body: "Document a process such as preparing a release in .trapgaint/skills/release/SKILL.md. Review changes to the skill alongside your code.",
    Icon: Layers,
    href: "/docs/skills",
  },
];

export default function EnterprisePage() {
  const breadcrumbJsonLd = buildBreadcrumbJsonLd([
    { name: "Home", path: "/" },
    { name: "Teams", path: "/enterprise" },
  ]);

  return (
    <div className="py-20 sm:py-28">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd) }}
      />
      <div className="tg-container">
        <div className="max-w-[580px] mb-16">
          <h1 className="tg-h1 text-[var(--fg-primary)] mb-4">
            TrapGaint for teams.
          </h1>
          <p className="text-[17px] leading-[1.55] text-[var(--fg-secondary)] mb-8">
            Give everyone who opens your repository the same starting point for working with the agent.
          </p>
          <div className="flex flex-wrap gap-3">
            <Link href="/docs/rules" className="tg-btn-primary">
              Write project rules
            </Link>
            <Link href="/docs/commands" className="tg-btn-secondary">
              Create a command <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5 mb-14">
          {PILLARS.map(({ title, body, href, Icon }) => (
            <Link href={href} key={title} className="tg-card p-6 [overflow-wrap:anywhere]">
              <Icon className="w-5 h-5 text-[var(--fg-muted)] mb-4" />
              <h2 className="text-[16px] font-medium text-[var(--fg-primary)] mb-2 flex items-center gap-2">{title} <ArrowRight className="w-4 h-4" /></h2>
              <p className="text-[14px] leading-[1.6] text-[var(--fg-secondary)]">{body}</p>
            </Link>
          ))}
        </div>

        <section className="tg-card p-6">
          <h2 className="tg-h3 text-[var(--fg-primary)] mb-4">A starting point for AGENTS.md</h2>
          <pre className="tg-code-block p-5 text-[13px] leading-[1.65] whitespace-pre-wrap">
            <code>{`# Working in this project
- Follow the conventions of the nearest package.
- Update the relevant tests when behavior changes.
- Summarize what you tested and call out any checks you skipped.`}</code>
          </pre>
        </section>
      </div>
    </div>
  );
}
