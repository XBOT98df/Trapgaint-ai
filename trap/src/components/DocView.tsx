import React from "react";
import Link from "next/link";
import { ArrowRight, Download } from "lucide-react";
import { DOC_ENTRIES, type DocEntry } from "@/data/trapgaint";
import { installerLink } from "@/lib/releases";

const LINK_TARGETS = {
  apk: installerLink("trapgaint-android-arm64.apk"),
  changelog: "/changelog",
  download: "/download",
  config: "/config.json",
  tui: "/tui.json",
} as const;

function InlineCodeText({ text }: { text: string }) {
  const parts = text.split(/(`[^`]+`)/g);
  return (
    <>
      {parts.map((part, idx) =>
        part.startsWith("`") && part.endsWith("`") ? (
          <code
            key={idx}
            className="px-1.5 py-0.5 rounded bg-[var(--bg-surface)] font-mono text-[13px] text-[var(--fg-primary)]"
          >
            {part.slice(1, -1)}
          </code>
        ) : (
          <React.Fragment key={idx}>{part}</React.Fragment>
        )
      )}
    </>
  );
}

export function DocView({ entry }: { entry: DocEntry }) {
  const index = DOC_ENTRIES.findIndex((d) => d.slug === entry.slug);
  const nextDoc = index >= 0 && index + 1 < DOC_ENTRIES.length ? DOC_ENTRIES[index + 1] : null;

  return (
    <div className="py-12 sm:py-16">
      <div className="tg-container grid min-w-0 grid-cols-1 lg:grid-cols-12 gap-10 items-start">
        {/* Sidebar Navigation */}
        <aside className="min-w-0 lg:col-span-3 lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto pb-6 lg:pb-0">
          <div className="text-[11.5px] font-mono uppercase tracking-[0.06em] text-[var(--fg-muted)] mb-3">
            Documentation
          </div>
          <nav className="flex max-w-full lg:flex-col gap-1 overflow-x-auto no-scrollbar" aria-label="Docs">
            {DOC_ENTRIES.map((item) => {
              const active = item.slug === entry.slug;
              const href = item.slug === "intro" ? "/docs" : `/docs/${item.slug}`;
              return (
                <Link
                  key={item.slug}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={`px-3 py-1.5 rounded-lg text-[13.5px] font-medium whitespace-nowrap transition-colors ${
                    active
                      ? "bg-[var(--bg-surface)] text-[var(--fg-primary)]"
                      : "text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
                  }`}
                >
                  {item.title}
                </Link>
              );
            })}
          </nav>
        </aside>

        {/* Doc Article */}
        <article className="min-w-0 w-full lg:col-span-9 max-w-[780px]">
          <div className="text-[12px] font-mono uppercase tracking-[0.06em] text-[var(--fg-muted)] mb-2">
            {entry.category}
          </div>
          <h1 className="tg-h1 break-words text-[var(--fg-primary)] mb-4">{entry.title}</h1>
          <p className="break-words text-[17px] leading-[1.6] text-[var(--fg-secondary)] mb-12">
            <InlineCodeText text={entry.summary} />
          </p>

          <div className="space-y-12">
            {entry.sections.map((sec) => (
              <section key={sec.heading}>
                <h2 className="tg-h3 text-[var(--fg-primary)] mb-3.5">{sec.heading}</h2>
                <div className="space-y-3.5 mb-5">
                  {sec.body.map((para) => (
                    <p
                      key={para}
                      className="min-w-0 break-words text-[15px] leading-[1.68] text-[var(--fg-secondary)]"
                    >
                      <InlineCodeText text={para} />
                    </p>
                  ))}
                </div>

                {sec.links?.length ? (
                  <div className="flex flex-wrap gap-2.5 my-5">
                    {sec.links.map((link) => {
                      const href = LINK_TARGETS[link.target];
                      if (link.target === "apk") {
                        return (
                          <a key={link.target} href={href} download className="tg-btn-primary tg-btn-sm max-w-full">
                            <Download className="w-3.5 h-3.5 shrink-0" />
                            <span>{link.label}</span>
                          </a>
                        );
                      }
                      const className = "tg-btn-secondary tg-btn-sm max-w-full";
                      if (href.endsWith(".json")) {
                        return (
                          <a
                            key={link.target}
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={className}
                          >
                            <span className="break-words">{link.label}</span>
                            <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                          </a>
                        );
                      }
                      return (
                        <Link key={link.target} href={href} className={className}>
                          <span className="break-words">{link.label}</span>
                          <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                        </Link>
                      );
                    })}
                  </div>
                ) : null}

                {sec.code ? (
                  <div className="tg-code-block max-w-full overflow-hidden my-5">
                    <div className="break-all px-4 py-2 bg-white/[0.03] font-mono text-[11.5px] text-[#706e67]">
                      {sec.code.filename}
                    </div>
                    <pre className="p-4 text-[12.5px] leading-[1.6] overflow-x-auto text-[#edecec]/90">
                      <code>{sec.code.content}</code>
                    </pre>
                  </div>
                ) : null}

                {sec.table ? (
                  <div className="tg-card overflow-hidden my-5">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="bg-[var(--bg-canvas)]/40 text-[12px] font-mono text-[var(--fg-muted)]">
                            {sec.table.headers.map((h) => (
                              <th key={h} className="py-2.5 px-4 font-medium">
                                {h}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="text-[13.5px]">
                          {sec.table.rows.map((row, idx) => (
                            <tr key={idx} className="even:bg-[var(--bg-canvas)]/20">
                              {row.map((cell, cIdx) => (
                                <td
                                  key={cIdx}
                                  className={`py-2.5 px-4 ${
                                    cIdx === 0
                                      ? "font-mono text-[var(--fg-primary)]"
                                      : "text-[var(--fg-secondary)]"
                                  }`}
                                >
                                  {cell}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : null}
              </section>
            ))}
          </div>

          {nextDoc ? (
            <div className="mt-14 pt-6 flex justify-end">
              <Link
                href={`/docs/${nextDoc.slug}`}
                className="tg-card px-5 py-3.5 hover:bg-[var(--bg-surface-hover)] transition-colors inline-flex items-center gap-3"
              >
                <div className="text-right">
                  <div className="text-[11px] font-mono text-[var(--fg-muted)]">Next chapter</div>
                  <div className="text-[14px] font-medium text-[var(--fg-primary)]">
                    {nextDoc.title}
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-[var(--fg-secondary)]" />
              </Link>
            </div>
          ) : null}
        </article>
      </div>
    </div>
  );
}
