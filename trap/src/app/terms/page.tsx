import type { Metadata } from "next";
import { buildBreadcrumbJsonLd, buildPageMetadata } from "@/lib/seo";

export const metadata: Metadata = buildPageMetadata({
  title: "Terms of Service",
  description:
    "Terms summary for using TrapGaint Desktop, Android, and SDK software with configured AI providers.",
  path: "/terms",
  keywords: ["TrapGaint terms of service", "TrapGaint software terms"],
});

export default function TermsPage() {
  const breadcrumbJsonLd = buildBreadcrumbJsonLd([
    { name: "Home", path: "/" },
    { name: "Terms of Service", path: "/terms" },
  ]);

  return (
    <div className="py-16 sm:py-24">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd) }}
      />
      <div className="tg-container max-w-[760px] space-y-6">
        <div className="text-[12px] font-mono uppercase tracking-[0.06em] text-[var(--fg-muted)]">
          Legal
        </div>
        <h1 className="tg-h1 text-[var(--fg-primary)]">Terms of Service</h1>
        <p className="text-[15px] leading-[1.7] text-[var(--fg-secondary)]">
          TrapGaint provides desktop and Android apps, SDKs, and related software for coding
          workflows. Use the software in accordance with applicable laws and the terms of any model
          provider or integration you choose to connect.
        </p>
        <p className="text-[15px] leading-[1.7] text-[var(--fg-secondary)]">
          You retain full ownership of all source code, prompts, custom skills, and generated outputs
          created inside your TrapGaint workspaces.
        </p>
      </div>
    </div>
  );
}
