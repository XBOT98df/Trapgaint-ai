import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { PlatformDownloads } from "@/components/Releases";
import { TrapGaintAppIcon } from "@/components/TrapGaintIcons";
import { buildBreadcrumbJsonLd, buildPageMetadata } from "@/lib/seo";

export const metadata: Metadata = buildPageMetadata({
  title: "Download TrapGaint for macOS, Windows, and Android",
  description: "Download the latest stable TrapGaint installer for macOS Apple silicon, Windows x64, or Android ARM64.",
  path: "/download",
  ogImage: "/og/download.png",
  keywords: [
    "download TrapGaint",
    "TrapGaint macOS",
    "TrapGaint Windows",
    "TrapGaint Android APK",
    "TrapGaint release history",
  ],
});

export default function DownloadPage() {
  const breadcrumbJsonLd = buildBreadcrumbJsonLd([
    { name: "Home", path: "/" },
    { name: "Download", path: "/download" },
  ]);

  return (
    <div className="py-10 sm:py-24">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd) }} />
      <div className="tg-container">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-3 sm:pb-12">
          <div>
            <div className="inline-flex items-center gap-2.5 mb-5">
              <TrapGaintAppIcon size={36} />
              <span className="font-mono text-[12.5px] text-[var(--fg-muted)]">TrapGaint · Available now</span>
            </div>
            <h1 className="tg-h1 text-[var(--fg-primary)] mb-4">Download TrapGaint</h1>
            <p className="text-[17px] text-[var(--fg-secondary)] max-w-[580px]">
              Choose your device to download the latest stable version. Select a version number to read its release
              notes.
            </p>
          </div>
          <Link
            href="/changelog"
            className="inline-flex items-center gap-1.5 text-[13.5px] font-medium text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
          >
            Release notes <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        <PlatformDownloads />

        <section className="pt-12 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="tg-h3 text-[var(--fg-primary)] mb-1">Get started</h2>
            <p className="text-[14px] text-[var(--fg-secondary)]">
              Install the app, connect a provider, choose a workspace, and start a session. See the setup guide for
              providers, permissions, and workspace tools.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Link href="/docs" className="tg-btn-secondary tg-btn-sm">
              <span>Read the setup guide</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
