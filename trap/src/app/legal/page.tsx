import type { Metadata } from "next";
import Link from "next/link";
import { buildBreadcrumbJsonLd, buildPageMetadata } from "@/lib/seo";

export const metadata: Metadata = buildPageMetadata({
  title: "Legal & Compliance",
  description: "Overview of TrapGaint security, privacy, and service terms.",
  path: "/legal",
  keywords: ["TrapGaint legal", "TrapGaint compliance", "TrapGaint terms"],
});

export default function LegalPage() {
  const breadcrumbJsonLd = buildBreadcrumbJsonLd([
    { name: "Home", path: "/" },
    { name: "Legal & Compliance", path: "/legal" },
  ]);

  return (
    <div className="py-16 sm:py-24">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd) }}
      />
      <div className="tg-container max-w-[760px] space-y-6">
        <div className="text-[12px] font-mono uppercase tracking-[0.06em] text-[var(--fg-muted)]">
          Resources
        </div>
        <h1 className="tg-h1 text-[var(--fg-primary)]">Legal & Compliance</h1>
        <p className="text-[15px] leading-[1.7] text-[var(--fg-secondary)]">
          Review TrapGaint policies governing workspace execution, privacy, and service usage.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4">
          <Link href="/security" className="tg-card p-5 hover:bg-[var(--bg-surface-hover)] transition-colors">
            <h2 className="text-[15px] font-medium text-[var(--fg-primary)] mb-1">Security</h2>
            <p className="text-[13px] text-[var(--fg-secondary)]">Permissions and connected services</p>
          </Link>
          <Link href="/privacy" className="tg-card p-5 hover:bg-[var(--bg-surface-hover)] transition-colors">
            <h2 className="text-[15px] font-medium text-[var(--fg-primary)] mb-1">Privacy Policy</h2>
            <p className="text-[13px] text-[var(--fg-secondary)]">Data handling and configured providers</p>
          </Link>
          <Link href="/terms" className="tg-card p-5 hover:bg-[var(--bg-surface-hover)] transition-colors">
            <h2 className="text-[15px] font-medium text-[var(--fg-primary)] mb-1">Terms</h2>
            <p className="text-[13px] text-[var(--fg-secondary)]">Software & API usage terms</p>
          </Link>
        </div>
      </div>
    </div>
  );
}
