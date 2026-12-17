import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { buildBreadcrumbJsonLd, buildPageMetadata } from "@/lib/seo";

export const metadata: Metadata = buildPageMetadata({
  title: "Pricing",
  description:
    "Learn how model providers charge for usage, download TrapGaint for your device, and browse the app changelog.",
  path: "/pricing",
});

export default function PricingPage() {
  const breadcrumbJsonLd = buildBreadcrumbJsonLd([
    { name: "Home", path: "/" },
    { name: "Pricing", path: "/pricing" },
  ]);

  return (
    <div className="py-20 sm:py-28">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd) }}
      />
      <div className="tg-container">
        <div className="max-w-[680px] mb-12">
          <h1 className="tg-h1 text-[var(--fg-primary)] mb-4">
            $10 in Pulse credits every day.
          </h1>
          <p className="text-[17px] leading-[1.6] text-[var(--fg-secondary)]">
            Sign in with a one-time code sent to your email.
            Each verified email gets one daily balance across your devices.
            Credits refresh at midnight UTC and unused credit expires. When you reach the limit, Pulse pauses.
          </p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 mb-10">
          <section className="tg-card p-7 flex flex-col items-start gap-5">
            <h2 className="tg-h3 text-[var(--fg-primary)]">TrapGaint Pulse</h2>
            <p className="text-[15px] leading-[1.6] text-[var(--fg-secondary)] flex-1">
              GPT-6.3 Astra uses $8 in credits per million input tokens, $0.40 per million cached input tokens,
              and $40 per million output tokens. Pulse reserves credit while each response is in progress.
            </p>
            <Link href="/account" className="tg-btn-primary">
              View my usage <ArrowRight className="w-4 h-4" />
            </Link>
          </section>
          <section className="tg-card p-7 flex flex-col items-start gap-5">
            <h2 className="tg-h3 text-[var(--fg-primary)]">Other providers</h2>
            <p className="text-[15px] leading-[1.6] text-[var(--fg-secondary)] flex-1">
              Sign in where supported or add a provider API key. API requests may be billed
              separately from a chat subscription. Review the provider’s rates and spending limits
              before you start.
            </p>
            <Link href="/docs/providers" className="tg-btn-secondary">
              Connect a provider <ArrowRight className="w-4 h-4" />
            </Link>
          </section>
        </div>
        <Link
          href="/changelog"
          className="inline-flex items-center gap-1.5 text-[14px] font-medium text-[var(--fg-primary)]"
        >
          Read the changelog <ArrowRight className="w-4 h-4" />
        </Link>
      </div>
    </div>
  );
}
