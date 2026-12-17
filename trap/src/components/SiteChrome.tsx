"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, X, Monitor, Sun, Moon } from "lucide-react";
import { DiscordIcon, TrapGaintWordmark } from "./TrapGaintIcons";
import { useThemeMode, type ThemeMode } from "./ThemeProvider";

const NAV_LINKS = [
  { label: "Desktop", href: "/desktop" },
  { label: "Android", href: "/docs/android" },
  { label: "Plugins", href: "/plugins" },
  { label: "Teams", href: "/enterprise" },
  { label: "Model costs", href: "/pricing" },
  { label: "Changelog", href: "/changelog" },
  { label: "Community", href: "/community" },
];

const FOOTER_COLUMNS = [
  {
    title: "Product",
    links: [
      { label: "Desktop", href: "/desktop" },
      { label: "Download", href: "/download" },
      { label: "Open in an IDE", href: "/ide" },
      { label: "Automations", href: "/automations" },
      { label: "Plugins & MCP", href: "/plugins" },
      { label: "Changelog", href: "/changelog" },
    ],
  },
  {
    title: "Platform",
    links: [
      { label: "Sessions & Workspaces", href: "/docs/sessions" },
      { label: "Providers & Models", href: "/docs/providers" },
      { label: "Built-in Agents", href: "/docs/agents" },
      { label: "Session Runtime", href: "/docs/runtime" },
      { label: "TypeScript SDK", href: "/docs/sdk" },
    ],
  },
  {
    title: "Documentation",
    links: [
      { label: "Installation", href: "/docs" },
      { label: "Configuration", href: "/docs/config" },
      { label: "MCP Servers", href: "/docs/mcp-servers" },
      { label: "Agent Skills", href: "/docs/skills" },
      { label: "Project rules", href: "/docs/rules" },
      { label: "Slash commands", href: "/docs/commands" },
      { label: "Hooks & Plugins", href: "/docs/plugins" },
    ],
  },
  {
    title: "Company",
    links: [
      { label: "Community & feedback", href: "/community" },
      { label: "Discord", href: "https://discord.gg/CHgQuTHET8" },
      { label: "Security", href: "/security" },
    ],
  },
  {
    title: "Legal",
    links: [
      { label: "Terms of Service", href: "/terms" },
      { label: "Privacy Policy", href: "/privacy" },
      { label: "Compliance", href: "/legal" },
    ],
  },
];

export function SiteHeader() {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const accountPage = pathname === "/login" || pathname === "/account";

  useEffect(() => {
    if (accountPage) return;
    const controller = new AbortController();
    fetch("/api/account", { cache: "no-store", signal: controller.signal })
      .then((response) => setSignedIn(response.ok && !!response.headers.get("content-type")?.includes("application/json")))
      .catch(() => undefined);
    return () => controller.abort();
  }, [accountPage]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  if (accountPage) return null;
  return (
    <header
      className={`sticky top-0 z-50 w-full transition-colors duration-150 ${
        scrolled
          ? "bg-[var(--bg-canvas)]/92 backdrop-blur-md"
          : "bg-[var(--bg-canvas)]"
      }`}
    >
      <div className="tg-container h-[52px] grid grid-cols-[1fr_auto] xl:grid-cols-[1fr_auto_1fr] items-center">
        <div className="justify-self-start">
          <Link
            href="/"
            className="inline-flex items-center hover:opacity-90 transition-opacity"
            aria-label="TrapGaint home"
          >
            <TrapGaintWordmark size={20} />
          </Link>
        </div>

        <nav
          className="hidden xl:flex items-center justify-center gap-5"
          aria-label="Primary"
        >
          {NAV_LINKS.map((item) => {
            const active =
              pathname === item.href ||
              (item.href !== "/" && pathname.startsWith(item.href + "/"));
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`text-[13.5px] tracking-[-0.008em] transition-colors whitespace-nowrap ${
                  active
                    ? "text-[var(--fg-primary)]"
                    : "text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="justify-self-end flex items-center gap-2">
          <Link href="/docs" className="hidden md:inline-flex tg-btn-nav-ghost">
            Docs
          </Link>
          <Link href={signedIn ? "/account" : "/login"} className="tg-btn-nav-ghost whitespace-nowrap">
            {signedIn ? "Account" : "Sign in"}
          </Link>
          <Link href="/download" className="tg-btn-nav-primary whitespace-nowrap max-sm:hidden!">
            Download
          </Link>

          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            className="xl:hidden inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--fg-primary)] hover:bg-[var(--bg-surface)]"
            aria-label={mobileOpen ? "Close menu" : "Open menu"}
          >
            {mobileOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {mobileOpen ? (
        <div className="xl:hidden bg-[var(--bg-surface)]">
          <nav className="tg-container py-3 flex flex-col gap-0.5" aria-label="Mobile">
            <Link href="/download" onClick={() => setMobileOpen(false)} className="sm:hidden px-3 py-2">Download</Link>
            {NAV_LINKS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className="px-3 py-2 rounded-md text-[14px] text-[var(--fg-secondary)] hover:text-[var(--fg-primary)] hover:bg-[var(--bg-surface)]"
              >
                {item.label}
              </Link>
            ))}
            <Link
              href="/docs"
              onClick={() => setMobileOpen(false)}
              className="px-3 py-2 rounded-md text-[14px] text-[var(--fg-secondary)] hover:text-[var(--fg-primary)] hover:bg-[var(--bg-surface)]"
            >
              Docs
            </Link>
          </nav>
        </div>
      ) : null}
    </header>
  );
}

export function SiteFooter() {
  const [themeMode, updateTheme] = useThemeMode();
  const pathname = usePathname();
  if (pathname === "/login" || pathname === "/account") return null;
  const options: { id: ThemeMode; label: string; Icon: React.ComponentType<{ className?: string }> }[] = [
    { id: "system", label: "System", Icon: Monitor },
    { id: "light", label: "Light", Icon: Sun },
    { id: "dark", label: "Dark", Icon: Moon },
  ];

  return (
    <footer className="bg-[var(--bg-surface)] mt-20">
      <div className="tg-container py-16">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-8 pb-14">
          {FOOTER_COLUMNS.map((column) => (
            <div key={column.title}>
              <h3 className="text-[13px] font-medium text-[var(--fg-muted)] mb-3.5">
                {column.title}
              </h3>
              <ul className="space-y-2.5">
                {column.links.map((link) => (
                  <li key={link.href + link.label}>
                    {link.href.startsWith("http") ? (
                      <a
                        href={link.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-[13.5px] text-[var(--fg-primary)]/85 hover:text-[var(--fg-primary)] transition-colors"
                      >
                        {link.label === "Discord" ? <DiscordIcon size={14} /> : null}
                        <span>{link.label}</span>
                      </a>
                    ) : (
                      <Link
                        href={link.href}
                        className="text-[13.5px] text-[var(--fg-primary)]/85 hover:text-[var(--fg-primary)] transition-colors"
                      >
                        {link.label}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="pt-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-[13px] text-[var(--fg-muted)]">
          <div className="flex flex-wrap items-center gap-4">
            <span>© 2026 TrapGaint</span>
            <Link href="/security" className="hover:text-[var(--fg-primary)] transition-colors">
              Local runtime &amp; your configured providers
            </Link>
          </div>

          <div
            className="inline-flex items-center p-0.5 rounded-full bg-[var(--bg-canvas)]"
            role="group"
            aria-label="Theme selector"
          >
            {options.map(({ id, label, Icon }) => {
              const active = themeMode === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => updateTheme(id)}
                  aria-pressed={active}
                  title={`${label} theme`}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[12px] font-medium transition-colors cursor-pointer ${
                    active
                      ? "bg-[var(--bg-surface)] text-[var(--fg-primary)]"
                      : "text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span className="sr-only sm:not-sr-only">{label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </footer>
  );
}
