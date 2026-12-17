"use client";

import { useState } from "react";
import { DESKTOP_SCREENS } from "@/data/trapgaint";
import { DesktopScreenshot } from "./TrapGaintShowcase";

const HERO_SCREENS = DESKTOP_SCREENS.filter((screen) =>
  ["workspace", "planmode", "models", "customize"].includes(screen.id),
);

export function DesktopExplorerClient({ hero = false }: { hero?: boolean }) {
  const screens = hero ? HERO_SCREENS : DESKTOP_SCREENS;
  const [current, setCurrent] = useState(screens[0]);

  return (
    <div id={hero ? "demo" : undefined} className={hero ? "tg-showcase" : "tg-explorer"}>
      <div className="tg-views" role="group" aria-label="Desktop views">
        {screens.map((screen) => (
          <button
            key={screen.id}
            type="button"
            aria-pressed={screen.id === current.id}
            onClick={() => setCurrent(screen)}
          >
            {hero ? screen.shortLabel : screen.label}
            {!hero && screen.shortcut && (
              <span className="hidden lg:inline font-mono text-[11px] text-[var(--fg-muted)]">
                {screen.shortcut}
              </span>
            )}
          </button>
        ))}
      </div>
      <div aria-live="polite">
        <DesktopScreenshot image={current.image} alt={`TrapGaint Desktop — ${current.title}`} hero={hero} />
        {!hero && (
          <p className="mt-4 text-[14px] leading-[1.6] text-[var(--fg-secondary)]">{current.caption}</p>
        )}
      </div>
    </div>
  );
}
