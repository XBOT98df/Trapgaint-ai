import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Download } from "lucide-react";
import { DesktopExplorerClient } from "@/components/DesktopExplorerClient";
import { CursorFeaturePanel } from "@/components/TrapGaintShowcase";
import { RecentReleases } from "@/components/Releases";
import { installerLink } from "@/lib/releases";
import {
  buildBreadcrumbJsonLd,
  buildPageMetadata,
  DEFAULT_DESCRIPTION,
  DEFAULT_TITLE,
  SITE_URL,
} from "@/lib/seo";

export const metadata: Metadata = buildPageMetadata({
  title: DEFAULT_TITLE,
  description: DEFAULT_DESCRIPTION,
  path: "/",
  ogImage: "/og/default.png",
  ogAlt: "TrapGaint Desktop — AI coding agent harness",
  absoluteTitle: true,
});

const PROVIDER_TILES = [
  { name: "OpenAI", icon: "/providers/openai.svg", span: "col-span-6 sm:col-span-3" },
  { name: "Google", icon: "/providers/google.svg", span: "col-span-6 sm:col-span-3" },
  { name: "xAI", icon: "/providers/xai.svg", span: "col-span-6 sm:col-span-3" },
  { name: "DeepSeek", icon: "/providers/deepseek.svg", span: "col-span-6 sm:col-span-3" },
  { name: "Moonshot AI", icon: "/providers/moonshotai.svg", span: "col-span-6 sm:col-span-3" },
  { name: "Alibaba", icon: "/providers/alibaba.svg", span: "col-span-6 sm:col-span-3" },
  { name: "Z.ai", icon: "/providers/zai.svg", span: "col-span-6 sm:col-span-3" },
  { name: "MiniMax", icon: "/providers/minimax.svg", span: "col-span-6 sm:col-span-3" },
  { name: "Mistral", icon: "/providers/mistral.svg", span: "col-span-4" },
  { name: "Xiaomi", icon: "/providers/xiaomi.svg", span: "col-span-4" },
  { name: "Meta", icon: "/providers/meta.svg", span: "col-span-4" },
];

export default function HomePage() {
  const homePageJsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage",
        "@id": `${SITE_URL}/#webpage`,
        url: SITE_URL,
        name: DEFAULT_TITLE,
        description: DEFAULT_DESCRIPTION,
        isPartOf: { "@id": `${SITE_URL}/#website` },
        about: { "@id": `${SITE_URL}/#software` },
        primaryImageOfPage: {
          "@type": "ImageObject",
          url: `${SITE_URL}/og/default.png`,
          width: 1200,
          height: 630,
        },
        inLanguage: "en-US",
      },
      buildBreadcrumbJsonLd([{ name: "Home", path: "/" }]),
    ],
  };

  return (
    <div>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(homePageJsonLd) }}
      />
      <section className="pt-14 pb-16 sm:pt-20 sm:pb-20">
        <div className="tg-container">
          <div className="max-w-[580px] mb-12 sm:mb-14">
            <h1 className="tg-h1 max-w-[520px] text-balance text-[var(--fg-primary)] mb-5">
              Plan, build, and review code with TrapGaint.
            </h1>
            <p className="text-[16px] leading-[1.6] text-[var(--fg-secondary)] mb-8 max-w-[540px]">
              Open a project, choose a model, and put an AI agent to work on your code.
              Available for macOS, Windows, and Android.
            </p>

            <div className="flex flex-wrap items-center gap-3">
              <Link href="/download" className="tg-btn-primary tg-desktop-download">
                <span>Desktop downloads</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
              <a href={installerLink("trapgaint-android-arm64.apk")} download className="tg-btn-secondary tg-android-download max-sm:order-first">
                <span>Download Android APK</span>
                <Download className="w-4 h-4" />
              </a>
              <Link href="/docs" className="text-[14px] text-[var(--fg-secondary)] hover:text-[var(--fg-primary)] px-2">
                Read docs
              </Link>
            </div>
          </div>

          <DesktopExplorerClient hero />
        </div>
      </section>

      <section className="py-16 sm:py-24">
        <div className="tg-container grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-14 items-start">
          <div className="lg:col-span-4">
            <h2 className="text-[18px] sm:text-[20px] font-normal tracking-[-0.02em] leading-[1.35] text-[var(--fg-primary)]">
              Connect a model provider
            </h2>
            <Link href="/docs/providers" className="mt-3 inline-flex items-center gap-1 text-sm text-[var(--accent)]">
              Provider setup guide <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          <div className="lg:col-span-8">
            <p className="text-[16px] leading-[1.6] text-[var(--fg-secondary)] max-w-[540px] mb-8">
              Open Settings → Providers to connect an account or add an OpenAI-compatible or
              Anthropic-compatible endpoint. The models you can use depend on your provider and account.
            </p>

            <div className="grid grid-cols-12 gap-1.5" aria-label="Model provider examples">
              {PROVIDER_TILES.map((provider) => (
                <div
                  key={provider.name}
                  title={provider.name}
                  className={`${provider.span} h-[76px] tg-card hover:bg-[var(--bg-surface-hover)] transition-colors flex items-center justify-center text-[var(--fg-primary)]/85`}
                >
                  <span
                    className="tg-provider-icon"
                    role="img"
                    aria-label={provider.name}
                    style={{
                      maskImage: `url(${provider.icon})`,
                      WebkitMaskImage: `url(${provider.icon})`,
                    }}
                  />
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="py-16 sm:py-24">
        <div className="tg-container space-y-10 sm:space-y-14">
          <CursorFeaturePanel
            title="Start with a plan."
            description="Ask Plan to trace a feature and outline the changes. Switch to Agent when you’re ready to edit."
            linkLabel="Explore agents"
            href="/docs/agents"
            image="/screenshots/screen-planmode.png"
            alt="Plan mode selected for a new checkout flow in TrapGaint Desktop"
          />

          <CursorFeaturePanel
            title="Guide a running task."
            description="Send a correction with Steer or queue the next task while the current one finishes."
            linkLabel="Learn about sessions"
            href="/docs/sessions"
            image="/screenshots/screen-agents.png"
            alt="Agent settings for follow-up messages in TrapGaint"
            reverse
          />

          <CursorFeaturePanel
            title="Connect your tools."
            description="Connect an MCP server to give your agent access to tools and data sources you choose."
            linkLabel="Set up MCP"
            href="/docs/mcp-servers"
            image="/screenshots/screen-mcp.png"
            alt="Apps and MCP server settings in TrapGaint"
          />

          <CursorFeaturePanel
            title="Find actions from the keyboard."
            description="Press ⌘K on macOS or Ctrl+K on Windows to open the command palette."
            linkLabel="Explore Desktop"
            href="/desktop"
            image="/screenshots/screen-palette.png"
            alt="TrapGaint Command Palette"
            reverse
          />
        </div>
      </section>

      <section className="py-20 sm:py-28">
        <div className="tg-container">
          <div className="flex items-baseline justify-between mb-8">
            <h2 className="text-[22px] font-normal tracking-[-0.02em] text-[var(--fg-primary)]">
              Changelog
            </h2>
            <Link
              href="/changelog"
              className="text-[14px] text-[var(--accent)] hover:opacity-80 transition-opacity inline-flex items-center gap-1"
            >
              <span>All release notes</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          <RecentReleases />
        </div>
      </section>

      <section className="py-32 sm:py-44 text-center">
        <div className="tg-container max-w-[600px]">
          <h2 className="text-[42px] sm:text-[56px] font-normal tracking-[-0.03em] leading-[1.06] text-[var(--fg-primary)] mb-8">
            Try TrapGaint now.
          </h2>
          <Link href="/download" className="tg-btn-primary">
            <span>Get TrapGaint</span>
            <ArrowRight className="w-4 h-4" />
          </Link>
          <Link href="/docs" className="mt-4 mx-auto flex w-fit items-center gap-1.5 text-[14px] text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]">
            Explore the documentation <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </section>
    </div>
  );
}
