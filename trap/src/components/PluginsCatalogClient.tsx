"use client";

import Link from "next/link";
import React, { useState } from "react";
import { ArrowRight, Search } from "lucide-react";
import { EXTENSION_CATALOG, type ExtensionItem } from "@/data/trapgaint";

const CATEGORIES: ("All" | ExtensionItem["kind"])[] = [
  "All", "Plugin", "MCP", "Skill", "Subagent", "Rule", "Command", "Hook",
];

const DOC_LINKS: Record<ExtensionItem["kind"], { label: string; href: string }> = {
  Plugin: { label: "Plugin guide", href: "/docs/plugins" },
  MCP: { label: "MCP server guide", href: "/docs/mcp-servers" },
  Skill: { label: "Skills guide", href: "/docs/skills" },
  Subagent: { label: "Agent guide", href: "/docs/agents" },
  Rule: { label: "Project rules guide", href: "/docs/rules" },
  Command: { label: "Commands guide", href: "/docs/commands" },
  Hook: { label: "Plugin hooks guide", href: "/docs/plugins" },
};

export function PluginsCatalogClient() {
  const [category, setCategory] = useState<"All" | ExtensionItem["kind"]>("All");
  const [query, setQuery] = useState("");
  const normalizedQuery = query.trim().toLowerCase();
  const filtered = EXTENSION_CATALOG.filter((item) => {
    const matchesCategory = category === "All" || item.kind === category;
    const matchesQuery = !normalizedQuery || [item.name, item.kind, item.summary, item.configSnippet].join(" ").toLowerCase().includes(normalizedQuery);
    return matchesCategory && matchesQuery;
  });

  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar" aria-label="Filter examples">
          {CATEGORIES.map((cat) => {
            const active = category === cat;
            const label = cat === "All" ? "All" : cat === "MCP" ? "MCP servers" : cat + "s";
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                aria-pressed={active}
                className={
                  "px-3.5 py-1.5 rounded-full text-[13px] transition-colors whitespace-nowrap cursor-pointer " +
                  (active
                    ? "bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]"
                    : "bg-[var(--btn-secondary-bg)] text-[var(--fg-secondary)] hover:text-[var(--fg-primary)] hover:bg-[var(--btn-secondary-hover)]")
                }
              >
                {label}
              </button>
            );
          })}
        </div>
        <div className="relative w-full sm:w-[270px]">
          <Search className="w-3.5 h-3.5 text-[var(--fg-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search examples..."
            aria-label="Search examples"
            className="w-full h-9 pl-9 pr-3 rounded-lg bg-[var(--bg-surface)] text-[13px] text-[var(--fg-primary)] placeholder:text-[var(--fg-muted)] focus:outline-none"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5 my-10" aria-live="polite">
        {filtered.map((item) => (
          <article key={item.slug} className="tg-card p-6 min-w-0 flex flex-col justify-between gap-5">
            <div className="min-w-0">
              <div className="flex items-center justify-between gap-3 mb-2">
                <h2 className="text-[16px] font-medium text-[var(--fg-primary)]">{item.name}</h2>
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-mono bg-[var(--bg-canvas)] text-[var(--fg-secondary)]">{item.kind}</span>
              </div>
              <p className="text-[14px] text-[var(--fg-secondary)] leading-[1.6] [overflow-wrap:anywhere]">{item.summary}</p>
            </div>
            <pre className="tg-code-block max-w-full p-3.5 text-[12px] overflow-x-auto text-[#edecec]/90">
              <code>{item.configSnippet}</code>
            </pre>
            <Link href={DOC_LINKS[item.kind].href} className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--fg-primary)]">
              {DOC_LINKS[item.kind].label} <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </article>
        ))}
        {filtered.length === 0 && (
          <p className="md:col-span-2 py-10 text-center text-[14px] text-[var(--fg-secondary)]">
            No examples match. Try another search or choose a different category.
          </p>
        )}
      </div>
    </>
  );
}
