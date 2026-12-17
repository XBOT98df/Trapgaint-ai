import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, BookOpen, Puzzle, Terminal } from "lucide-react";

import { buildBreadcrumbJsonLd, buildPageMetadata } from "@/lib/seo";

export const metadata: Metadata = buildPageMetadata({
  title: "Automations",
  description:
    "Save repeatable work as project commands, skills, and plugin hooks. Learn how experimental local scheduling works in TrapGaint.",
  path: "/automations",
});

const WORKFLOWS = [
  {
    title: "Commands",
    detail: "Turn a prompt into a slash command you can run on demand, such as a review of your current changes.",
    href: "/docs/commands",
    Icon: Terminal,
  },
  {
    title: "Skills",
    detail: "Write a SKILL.md file with the steps for a task like preparing release notes. The agent can load it when relevant.",
    href: "/docs/skills",
    Icon: BookOpen,
  },
  {
    title: "Plugin hooks",
    detail: "Run your own JavaScript or TypeScript when a session starts or a tool runs. Only load plugins you trust.",
    href: "/docs/plugins",
    Icon: Puzzle,
  },
];

export default function AutomationsPage() {
  const breadcrumbJsonLd = buildBreadcrumbJsonLd([
    { name: "Home", path: "/" },
    { name: "Automations", path: "/automations" },
  ]);

  return (
    <div className="py-20 sm:py-28">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd) }}
      />
      <div className="tg-container">
        <div className="max-w-[580px] mb-16">
          <h1 className="tg-h1 text-[var(--fg-primary)] mb-4">Automations</h1>
          <p className="text-[17px] leading-[1.55] text-[var(--fg-secondary)]">
            Save the steps you repeat in a project, then run them from a chat or respond to session events.
          </p>
        </div>

        <section className="tg-card p-6 mb-8">
          <h2 className="tg-h3 text-[var(--fg-primary)] mb-3">Create a review command</h2>
          <p className="text-[15px] leading-[1.6] text-[var(--fg-secondary)] mb-5 [overflow-wrap:anywhere]">
            Save this prompt in <code>.trapgaint/commands/check-tests.md</code> at the root of your
            project. Type <code>/check-tests</code> in a new chat to reuse it.
          </p>
          <pre className="tg-code-block p-5 text-[13px] leading-[1.65] whitespace-pre-wrap">
            <code>{`---
description: Check test coverage for this change
---
Review the current diff and the related tests.
List untested behavior and suggest one test for each gap.
Leave the files unchanged.`}</code>
          </pre>
        </section>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5 mb-12">
          {WORKFLOWS.map(({ title, detail, href, Icon }) => (
            <Link href={href} key={title} className="tg-card p-6">
              <Icon className="w-5 h-5 text-[var(--fg-muted)] mb-4" />
              <h2 className="text-[16px] font-medium text-[var(--fg-primary)] mb-2 flex items-center gap-2">{title} <ArrowRight className="w-4 h-4" /></h2>
              <p className="text-[14px] leading-[1.6] text-[var(--fg-secondary)]">{detail}</p>
            </Link>
          ))}
        </div>

        <section className="max-w-[720px] mb-10">
          <h2 className="tg-h3 text-[var(--fg-primary)] mb-3">Experimental local schedules</h2>
          <p className="text-[15px] leading-[1.65] text-[var(--fg-secondary)]">
            When the experimental scheduling tool is enabled, you can ask for a one-time reminder
            or a recurring prompt. Keep TrapGaint running. After a restart, ask it to list the
            project’s schedules to reactivate them. It skips runs missed by more than five minutes.
          </p>
        </section>

        <Link href="/download" className="tg-btn-primary">
          Download TrapGaint <ArrowRight className="w-4 h-4" />
        </Link>
      </div>
    </div>
  );
}
