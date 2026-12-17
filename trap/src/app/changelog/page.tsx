import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Rss } from "lucide-react";
import { ReleaseHistory } from "@/components/Releases";
import { buildBreadcrumbJsonLd, buildPageMetadata } from "@/lib/seo";

export const metadata: Metadata = buildPageMetadata({
  title: "Changelog",
  description:
    "Read the release notes and download installers for every published version of TrapGaint for desktop and Android.",
  path: "/changelog",
  keywords: ["TrapGaint changelog", "TrapGaint release notes", "TrapGaint updates"],
});

export default function ChangelogPage() {
  const breadcrumbJsonLd = buildBreadcrumbJsonLd([
    { name: "Home", path: "/" },
    { name: "Changelog", path: "/changelog" },
  ]);

  return (
    <div className="py-16 sm:py-24">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd) }} />
      <div className="tg-container">
        <div className="max-w-[920px] mx-auto">
          <div className="flex flex-wrap items-end justify-between gap-6 pb-10">
            <div>
              <h1 className="tg-h1 text-[var(--fg-primary)] mb-3">Changelog</h1>
              <p className="text-[16px] text-[var(--fg-secondary)]">
                Release notes and downloads for every version of TrapGaint.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Link href="/download" className="tg-btn-primary tg-btn-sm">
                Latest downloads <ArrowRight className="w-3.5 h-3.5" />
              </Link>
              <a href="/feed.xml" className="tg-btn-secondary tg-btn-sm">
                <Rss className="w-3.5 h-3.5" /> RSS
              </a>
            </div>
          </div>
          <ReleaseHistory />
        </div>
      </div>
    </div>
  );
}
