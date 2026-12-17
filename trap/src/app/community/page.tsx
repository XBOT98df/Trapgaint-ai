import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, Bell, Puzzle, MessageSquare } from "lucide-react";
import { DiscordIcon, TrapGaintAppIcon } from "@/components/TrapGaintIcons";
import { buildBreadcrumbJsonLd, buildPageMetadata } from "@/lib/seo";

const DISCORD_INVITE_URL = "https://discord.gg/CHgQuTHET8";

export const metadata: Metadata = buildPageMetadata({
  title: "Community & Discord",
  description:
    "Join TrapGaint on Discord to discuss projects, get setup help, and share feedback. Read the changelog for macOS, Windows, and Android releases.",
  path: "/community",
  ogImage: "/og/default.png",
  keywords: [
    "TrapGaint Discord",
    "TrapGaint community",
    "TrapGaint updates",
    "AI coding agent Discord",
  ],
});

const HIGHLIGHTS = [
  {
    Icon: Bell,
    title: "Release discussions",
    description:
      "Compare notes on new versions and share installation tips for macOS, Windows, and Android.",
  },
  {
    Icon: Puzzle,
    title: "Skills, plugins, and MCP",
    description:
      "Share a useful SKILL.md file, show how you set up an MCP server, or ask for feedback on a plugin.",
  },
  {
    Icon: MessageSquare,
    title: "Product feedback",
    description:
      "Suggest a feature or describe an issue. Include your app version and operating system, and remove private code and keys from examples.",
  },
];

export default function CommunityPage() {
  const breadcrumbJsonLd = buildBreadcrumbJsonLd([
    { name: "Home", path: "/" },
    { name: "Community", path: "/community" },
  ]);

  return (
    <div className="py-16 sm:py-24">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd) }}
      />
      <div className="tg-container">
        <div className="max-w-[600px] mb-16">
          <div className="inline-flex items-center gap-2.5 mb-5">
            <TrapGaintAppIcon size={34} />
            <span className="font-mono text-[12.5px] text-[var(--fg-muted)]">
              Official Community
            </span>
          </div>
          <h1 className="tg-h1 text-[var(--fg-primary)] mb-5">
            Join the TrapGaint community.
          </h1>
          <p className="text-[17px] leading-[1.6] text-[var(--fg-secondary)] mb-8">
            Meet other TrapGaint users on Discord. Ask about a provider, compare project setups,
            or show what you built with the harness.
          </p>

          <div className="flex flex-wrap items-center gap-3">
            <a
              href={DISCORD_INVITE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="tg-btn-primary"
            >
              <DiscordIcon size={17} />
              <span>Join Discord</span>
              <ArrowUpRight className="w-4 h-4" />
            </a>
            <Link href="/changelog" className="tg-btn-secondary">
              Read the changelog <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        </div>

        <section className="py-4" aria-label="What happens in the community">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {HIGHLIGHTS.map(({ Icon, title, description }) => (
              <div key={title} className="tg-card p-7 flex flex-col justify-between gap-4">
                <div>
                  <Icon className="w-5 h-5 text-[var(--fg-muted)] mb-5" />
                  <h2 className="text-[17px] font-medium tracking-[-0.01em] text-[var(--fg-primary)] mb-2.5">
                    {title}
                  </h2>
                  <p className="text-[14.5px] leading-[1.6] text-[var(--fg-secondary)]">
                    {description}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="pt-14 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="tg-h3 text-[var(--fg-primary)] mb-1">
              Get the latest version
            </h2>
            <p className="text-[14px] text-[var(--fg-secondary)]">
              Choose the installer for your Mac, Windows PC, or Android device.
            </p>
          </div>
          <Link href="/download" className="tg-btn-secondary tg-btn-sm">
            Download TrapGaint <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </section>
      </div>
    </div>
  );
}
