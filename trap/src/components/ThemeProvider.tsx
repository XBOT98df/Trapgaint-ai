"use client";

import { useSyncExternalStore } from "react";

export type ThemeMode = "system" | "light" | "dark";

const STORAGE_KEY = "trapgaint-theme-mode";
const listeners = new Set<() => void>();

function getStoredMode(): ThemeMode {
  if (typeof window === "undefined") return "dark";
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === "light" || saved === "dark" || saved === "system") return saved;
  } catch {
    // Ignore storage read errors in restricted contexts
  }
  return "dark";
}

function resolveDocumentTheme(mode: ThemeMode): "light" | "dark" {
  if (mode === "light") return "light";
  if (mode === "dark") return "dark";
  if (typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: light)").matches) {
    return "light";
  }
  return "dark";
}

function applyThemeToDocument(mode: ThemeMode) {
  if (typeof document === "undefined") return;
  const resolved = resolveDocumentTheme(mode);
  document.documentElement.setAttribute("data-theme", resolved);
  document.documentElement.classList.toggle("dark", resolved === "dark");
  document.documentElement.style.colorScheme = resolved;
}

export function setThemeMode(mode: ThemeMode) {
  try {
    window.localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // Ignore storage write errors
  }
  applyThemeToDocument(mode);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  applyThemeToDocument(getStoredMode());
  const media =
    typeof window !== "undefined" ? window.matchMedia?.("(prefers-color-scheme: light)") : undefined;
  const handleMedia = () => {
    if (getStoredMode() === "system") {
      applyThemeToDocument("system");
      listener();
    }
  };
  media?.addEventListener?.("change", handleMedia);
  return () => {
    listeners.delete(listener);
    media?.removeEventListener?.("change", handleMedia);
  };
}

export function useThemeMode(): [ThemeMode, (mode: ThemeMode) => void] {
  const mode = useSyncExternalStore(subscribe, getStoredMode, () => "dark" as ThemeMode);
  return [mode, setThemeMode];
}
