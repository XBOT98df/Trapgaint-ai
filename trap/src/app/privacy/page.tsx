import type { Metadata } from "next";
import { buildBreadcrumbJsonLd, buildPageMetadata } from "@/lib/seo";

export const metadata: Metadata = buildPageMetadata({
  title: "Privacy Policy",
  description:
    "How TrapGaint handles coding workspace data and connects to model providers configured by the user.",
  path: "/privacy",
  keywords: ["TrapGaint privacy", "coding workspace data", "model provider privacy"],
});

export default function PrivacyPage() {
  const breadcrumbJsonLd = buildBreadcrumbJsonLd([
    { name: "Home", path: "/" },
    { name: "Privacy Policy", path: "/privacy" },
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
        <h1 className="tg-h1 text-[var(--fg-primary)]">Privacy Policy</h1>
        <p className="text-[15px] leading-[1.7] text-[var(--fg-secondary)]">
          TrapGaint Desktop and Android run the app’s coding workflow on the device or configured
          local runtime. When you connect a model provider, that provider processes the requests
          needed to return model responses. Review the selected provider’s privacy terms before
          sending workspace content.
        </p>
        <p className="text-[15px] leading-[1.7] text-[var(--fg-secondary)]">
          We send a one-time code through BillionMail to verify your email address. We use the address
          to recognize your account and apply one daily Pulse balance. You can sign out on all devices.
          Promotional emails are optional. You can unsubscribe in your account or through a link in each message.
        </p>
        <p className="text-[15px] leading-[1.7] text-[var(--fg-secondary)]">
          Pulse sends your model requests and the context you include through TrapGaint’s server to the
          external model gateway at sub.omniai.cc. The credit ledger records request times, status, token counts,
          and credit usage without recording prompts or replies. Ledger entries are eligible for removal after
          31 days. Choose your own provider in Settings if you prefer a different service.
        </p>
      </div>
    </div>
  );
}
