import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { buildBreadcrumbJsonLd, buildPageMetadata } from "@/lib/seo";

export const metadata: Metadata = buildPageMetadata({
  title: "IDE integration",
  description:
    "Open a local TrapGaint project directory in an installed code editor from the chat actions menu.",
  path: "/ide",
});

const EDITORS = [
  "VS Code",
  "Cursor",
  "Zed",
  "Sublime Text",
  "TextMate",
  "Antigravity",
  "Xcode",
  "Android Studio",
];

export default function IdePage() {
  const breadcrumbJsonLd = buildBreadcrumbJsonLd([
    { name: "Home", path: "/" },
    { name: "IDE integration", path: "/ide" },
  ]);

  return (
    <div className="py-16 sm:py-24">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd) }}
      />
      <div className="tg-container max-w-[760px]">
        <div className="max-w-[720px] mb-12">
          <div className="text-[12px] font-mono uppercase tracking-[0.06em] text-[var(--fg-muted)] mb-3">
            Desktop app · local projects
          </div>
          <h1 className="tg-h1 text-[var(--fg-primary)] mb-4">Open your project in an editor.</h1>
          <p className="text-[17px] leading-[1.6] text-[var(--fg-secondary)]">
            From a local project chat, open the chat actions menu and choose <strong className="font-medium text-[var(--fg-primary)]">Open in IDE</strong>.
            TrapGaint can open the project directory in an installed editor supported by your system.
          </p>
        </div>

        <section className="tg-card p-6 mb-8">
          <h2 className="tg-h3 text-[var(--fg-primary)] mb-3">Supported editors</h2>
          <p className="text-[15px] leading-[1.6] text-[var(--fg-secondary)] mb-4">
            TrapGaint checks for installed editors and shows the ones available on your system.
          </p>
          <ul className="flex flex-wrap gap-2" aria-label="Supported code editors">
            {EDITORS.map((editor) => (
              <li key={editor} className="px-3 py-1.5 rounded-full bg-[var(--bg-canvas)] text-[13px] text-[var(--fg-primary)]">
                {editor}
              </li>
            ))}
          </ul>
        </section>

        <section className="tg-card p-6 mb-10">
          <h2 className="tg-h3 text-[var(--fg-primary)] mb-3">Use the same project folder</h2>
          <p className="text-[15px] leading-[1.6] text-[var(--fg-secondary)]">
            This action opens the directory in your editor. It does not install an IDE extension or
            transfer the active selection into a prompt. It is available for local workspaces when
            the desktop app can open local paths.
          </p>
        </section>

        <Link href="/download" className="tg-btn-primary mr-4">
          Download the desktop app <ArrowRight className="w-4 h-4" />
        </Link>
        <Link href="/docs" className="inline-flex items-center gap-1.5 text-[14px] font-medium text-[var(--fg-primary)]">
          Read the getting started guide <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      </div>
    </div>
  );
}
