import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Keyboard } from "lucide-react";
import { DesktopExplorerClient } from "@/components/DesktopExplorerClient";
import { buildBreadcrumbJsonLd, buildPageMetadata } from "@/lib/seo";

export const metadata: Metadata = buildPageMetadata({
  title: "TrapGaint Desktop",
  description:
    "Explore TrapGaint Desktop for macOS Apple silicon and Windows x64. Use Build and Plan agents, connect a model provider, work with workspace tools, and extend your setup.",
  path: "/desktop",
  ogImage: "/og/desktop.png",
  keywords: [
    "TrapGaint Desktop app",
    "AI coding workbench",
    "Build and Plan mode",
    "Command Palette shortcuts",
  ],
});

const SHORTCUTS = [
  { keys: "⌘/Ctrl+K", action: "Open the command palette" },
  { keys: "⌘/Ctrl+O", action: "Open a project" },
  { keys: "⌘/Ctrl+T", action: "Start a new chat" },
  { keys: "⌘/Ctrl+B", action: "Toggle the sidebar" },
];

export default function DesktopPage() {
  const breadcrumbJsonLd = buildBreadcrumbJsonLd([
    { name: "Home", path: "/" },
    { name: "Desktop", path: "/desktop" },
  ]);

  return (
    <div className="py-20 sm:py-28">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd) }}
      />
      <div className="tg-container">
        <div className="max-w-[580px] mb-16">
          <h1 className="tg-h1 text-[var(--fg-primary)] mb-4">TrapGaint Desktop</h1>
          <p className="text-[17px] leading-[1.55] text-[var(--fg-secondary)] mb-8">
            Open a project on macOS or Windows, choose a model, and work across chats, files, and the terminal.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Link href="/download" className="tg-btn-primary">
              <span>Download for desktop</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
            <Link href="/docs" className="tg-btn-secondary">
              Read docs
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>

        <section className="mb-20" aria-label="Interactive desktop preview">
          <DesktopExplorerClient />
        </section>

        {/* Keyboard Shortcuts & Architecture Grid */}
        <section className="pt-14 grid grid-cols-1 md:grid-cols-2 gap-8">
          <div className="tg-card p-6">
            <div className="inline-flex items-center gap-2 font-mono text-[12px] text-[var(--fg-muted)] mb-3">
              <Keyboard className="w-3.5 h-3.5" />
              <span>Keyboard Bindings</span>
            </div>
            <h2 className="tg-h3 text-[var(--fg-primary)] mb-4">Built for speed</h2>
            <div className="space-y-3">
              {SHORTCUTS.map((s) => (
                <div key={s.keys} className="py-1 flex items-center justify-between gap-4">
                  <span className="text-[14px] text-[var(--fg-secondary)]">{s.action}</span>
                  <kbd className="px-2 py-0.5 rounded bg-[var(--bg-canvas)] font-mono text-[12px] text-[var(--fg-primary)]">
                    {s.keys}
                  </kbd>
                </div>
              ))}
            </div>
          </div>

          <div className="tg-card p-6 flex flex-col justify-between">
            <div>
              <div className="font-mono text-[12px] text-[var(--fg-muted)] mb-3">
                Under the Hood
              </div>
              <h2 className="tg-h3 text-[var(--fg-primary)] mb-4">Desktop Runtime Architecture</h2>
              <p className="text-[14.5px] leading-[1.65] text-[var(--fg-secondary)] mb-4">
                TrapGaint Desktop runs a local service that manages project files, terminal commands,
                and session history. Model requests go to the provider you connect. Use Open in IDE
                to continue editing the project in your preferred editor.
              </p>
            </div>
            <div className="flex flex-wrap gap-3 pt-4">
              <Link
                href="/docs/runtime"
                className="inline-flex items-center gap-1.5 text-[14px] font-medium text-[var(--fg-primary)]"
              >
                Read architecture docs <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
