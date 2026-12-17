"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Apple, ArrowRight, Download, Link2, Monitor, Smartphone } from "lucide-react";
import snapshot from "@/data/releases.json";
import { DOWNLOAD_TARGETS } from "@/data/trapgaint";
import { currentRelease, installerLink, installers, releaseDate, releaseLink, type Release } from "@/lib/releases";

const icons = { apple: Apple, windows: Monitor, phone: Smartphone };

function useReleases() {
  const [releases, setReleases] = useState<Release[]>(snapshot);
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let loading = false;
    async function refresh() {
      if (loading || document.hidden) return;
      loading = true;
      try {
        const response = await fetch("/changelog.json", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("Feed unavailable");
        const data: { releases: Release[] } = await response.json();
        if (
          !Array.isArray(data.releases) ||
          !data.releases.length ||
          !data.releases.every(
            (item) =>
              item &&
              typeof item.tag === "string" &&
              typeof item.title === "string" &&
              typeof item.notes === "string" &&
              Number.isFinite(Date.parse(item.published)) &&
              Array.isArray(item.files),
          )
        )
          throw new Error("Invalid feed");
        const source = response.headers.get("X-Release-Source");
        const stale = source === "stale" || source === "snapshot";
        setReleases((previous) => (stale && previous !== snapshot ? previous : data.releases));
        setOffline(stale);
      } catch {
        if (!controller.signal.aborted) setOffline(true);
      } finally {
        loading = false;
      }
    }
    void refresh();
    const interval = window.setInterval(refresh, 5 * 60 * 1000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    return () => {
      controller.abort();
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", refresh);
    };
  }, []);
  return { releases, offline };
}

function SavedReleases() {
  return (
    <p role="status" className="mb-5 text-sm text-[var(--fg-secondary)]">
      Showing saved releases. We’ll check for updates again shortly.
    </p>
  );
}

export function RecentReleases() {
  const history = useReleases();
  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
      {history.releases.slice(0, 3).map((release) => (
        <Link
          key={release.tag}
          href={releaseLink(release.tag)}
          className="tg-card p-6 sm:p-7 hover:bg-[var(--bg-surface-hover)] transition-colors [overflow-wrap:anywhere]"
        >
          <div className="flex items-center justify-between text-[13px] text-[var(--fg-muted)] mb-4">
            <time dateTime={release.published}>{releaseDate.format(new Date(release.published))}</time>
            <ArrowRight size={16} />
          </div>
          <h3 className="text-[17px] tracking-[-0.015em] mb-2">
            {release.title}
            {release.prerelease && " · Preview"}
          </h3>
          <p className="text-sm text-[var(--fg-secondary)] line-clamp-3">{release.notes}</p>
        </Link>
      ))}
    </div>
  );
}

export function ReleaseHistory() {
  const history = useReleases();
  const latest = currentRelease(history.releases);
  const scrolled = useRef(false);
  useEffect(() => {
    // A link to a newly published release may have no target in the static HTML yet.
    if (scrolled.current || !location.hash) return;
    const target = history.releases.find((item) => releaseLink(item.tag).endsWith(location.hash));
    if (!target) return;
    scrolled.current = true;
    document.getElementById(target.tag)?.scrollIntoView({ behavior: "instant" });
  }, [history.releases]);

  return (
    <div>
      {history.offline && <SavedReleases />}
      {history.releases.map((release) => (
        <article
          key={release.tag}
          id={release.tag}
          className="grid sm:grid-cols-[185px_minmax(0,1fr)] gap-3 sm:gap-6 border-t border-[var(--border-strong)] py-8 scroll-mt-16 [overflow-wrap:anywhere]"
        >
          <div className="flex flex-wrap sm:flex-col items-center sm:items-start gap-3">
            <time dateTime={release.published} className="text-[13px] text-[var(--fg-muted)] sm:pt-1">
              {releaseDate.format(new Date(release.published))}
            </time>
            {(release === latest || release.prerelease) && (
              <span className="px-2.5 py-0.5 rounded-full text-[12px] bg-[var(--accent-soft)] text-[var(--accent)]">
                {release.prerelease ? "Preview" : "Latest"}
              </span>
            )}
          </div>
          <div className="min-w-0">
            <h2 className="tg-h3 mb-2.5">
              <a href={releaseLink(release.tag)} className="inline-flex items-center gap-2 hover:text-[var(--accent)]">
                {release.title}
                {!release.title.includes(release.tag.replace(/^v/i, "")) && ` · ${release.tag}`}
                <Link2 size={15} className="shrink-0 text-[var(--fg-muted)]" />
              </a>
            </h2>
            <p dir="auto" className="text-[15px] leading-relaxed text-[var(--fg-secondary)] whitespace-pre-wrap">
              {release.notes}
            </p>
            <div className="mt-5 flex flex-wrap gap-2">
              {release.files
                .filter((file) => Object.hasOwn(installers, file))
                .map((file) => (
                  <a
                    key={file}
                    href={installerLink(file, release.tag)}
                    download={file}
                    aria-label={`Download ${installers[file]} ${release.tag}`}
                    className="inline-flex items-center gap-2 rounded-md px-3 py-2.5 bg-[var(--btn-secondary-bg)] hover:bg-[var(--btn-secondary-hover)] text-[13px]"
                  >
                    <Download size={14} /> {installers[file]}
                  </a>
                ))}
            </div>
          </div>
        </article>
      ))}
    </div>
  );
}

export function PlatformDownloads() {
  const history = useReleases();
  return (
    <section className="py-6">
      <h2 className="tg-h3 text-[var(--fg-primary)] mb-6">Platforms</h2>
      {history.offline && <SavedReleases />}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {DOWNLOAD_TARGETS.map((target) => {
          const Icon = icons[target.icon];
          const release = currentRelease(history.releases, target.fileName);
          return (
            <div
              key={target.platform}
              className="tg-card p-6 flex flex-col justify-between gap-6 max-lg:last:order-first"
            >
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <h3 className="inline-flex items-center gap-2.5 text-[16px] font-medium">
                    <Icon size={17} /> {target.platform}
                  </h3>
                  {release && (
                    <Link
                      href={releaseLink(release.tag)}
                      aria-label={`Read release notes for ${release.tag}`}
                      className="px-2.5 py-0.5 rounded-full text-[12px] font-mono bg-[var(--accent-soft)] text-[var(--accent)] hover:underline [overflow-wrap:anywhere]"
                    >
                      {release.tag}
                    </Link>
                  )}
                </div>
                <p className="font-mono text-[12.5px] text-[var(--fg-muted)] mb-3">{target.arch}</p>
                <p className="text-[14px] leading-[1.6] text-[var(--fg-secondary)]">{target.summary}</p>
              </div>
              {release ? (
                <a
                  href={installerLink(target.fileName)}
                  download={target.fileName}
                  className="tg-btn-primary tg-btn-sm self-start"
                >
                  {target.action} <Download size={15} />
                </a>
              ) : (
                <p className="text-sm">No stable installer available.</p>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
