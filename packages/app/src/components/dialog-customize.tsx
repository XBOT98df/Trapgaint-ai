import { Component, createSignal, createMemo, For, Show, onMount } from "solid-js"
import { Dialog, DialogHeader, DialogBody } from "@trapgaint-ai/ui/v2/dialog-v2"
import { ButtonV2 } from "@trapgaint-ai/ui/v2/button-v2"
import { Switch } from "@trapgaint-ai/ui/v2/switch-v2"
import { SelectV2 } from "@trapgaint-ai/ui/v2/select-v2"
import { useDialog } from "@trapgaint-ai/ui/context/dialog"
import { useTheme } from "@trapgaint-ai/ui/theme/context"
import { useSettings } from "@/context/settings"
import { useLanguage } from "@/context/language"
import { playSoundById, SOUND_OPTIONS } from "@/utils/sound"
import {
  LogoChatGPT,
  LogoClassic,
  LogoMinimal,
  LogoCyber,
  getAppLogoStyle,
  setAppLogoStyle,
  type AppLogoStyle,
} from "./app-logos"

export const ACCENT_PRESETS = [
  { id: "blue", label: "Classic Blue", hex: "#2563eb" },
  { id: "cyan", label: "Electric Cyan", hex: "#00e5ff" },
  { id: "purple", label: "Neon Violet", hex: "#a855f7" },
  { id: "emerald", label: "Vivid Emerald", hex: "#22c55e" },
  { id: "orange", label: "Sunset Orange", hex: "#f97316" },
  { id: "rose", label: "Radiant Rose", hex: "#f43f5e" },
  { id: "amber", label: "Solar Amber", hex: "#f59e0b" },
]

const PlayIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" class="w-3.5 h-3.5">
    <path d="M8 5v14l11-7z" />
  </svg>
)

export const DialogCustomize: Component = () => {
  const dialog = useDialog()
  const theme = useTheme()
  const settings = useSettings()
  const language = useLanguage()

  const [activeAccent, setActiveAccent] = createSignal(
    localStorage.getItem("trapgaint-accent-color") ?? "#2563eb"
  )
  const [activeLogo, setActiveLogo] = createSignal<AppLogoStyle>(getAppLogoStyle())
  const [previewCopied, setPreviewCopied] = createSignal(false)
  const [playingSound, setPlayingSound] = createSignal<string | null>(null)

  onMount(() => {
    void theme.loadThemes()
  })

  const currentScheme = () => theme.colorScheme()

  const setScheme = (scheme: "system" | "light" | "dark") => {
    theme.setColorScheme(scheme)
  }

  const selectAccent = (hex: string) => {
    setActiveAccent(hex)
    localStorage.setItem("trapgaint-accent-color", hex)
    document.documentElement.style.setProperty("--color-accent", hex)
    document.documentElement.style.setProperty("--theme-accent", hex)
    window.dispatchEvent(new CustomEvent("trapgaint-accent-changed", { detail: hex }))
  }

  const selectLogo = (style: AppLogoStyle) => {
    setActiveLogo(style)
    setAppLogoStyle(style)
  }

  const playPreview = (soundId: string) => {
    setPlayingSound(soundId)
    void playSoundById(soundId).then((cleanup) => {
      setTimeout(() => {
        cleanup?.()
        setPlayingSound(null)
      }, 1200)
    })
  }

  const copyConfig = () => {
    const configStr = JSON.stringify(
      {
        scheme: currentScheme(),
        theme: theme.themeId(),
        accent: activeAccent(),
        logo: activeLogo(),
        sounds: {
          agent: settings.sounds.agent(),
          permissions: settings.sounds.permissions(),
          errors: settings.sounds.errors(),
        },
      },
      null,
      2
    )
    navigator.clipboard?.writeText(configStr)
    setPreviewCopied(true)
    setTimeout(() => setPreviewCopied(false), 2000)
  }

  const themeOptions = createMemo(() =>
    theme.ids().map((id) => ({
      id,
      name: theme.name(id),
    }))
  )

  const noneSound = { id: "none", label: "sound.option.none" } as const
  const soundSelectOptions = [noneSound, ...SOUND_OPTIONS]

  return (
    <Dialog
      size="x-large"
      containerClass="!w-[min(calc(100vw-48px),740px)] !h-[min(calc(100vh-64px),840px)] !max-w-[740px] !rounded-[16px] !border !border-v2-border-border-base !bg-v2-background-bg-layer-01 shadow-2xl overflow-hidden"
      class="w-full h-full flex flex-col overflow-hidden"
    >
      <DialogHeader closeLabel="Close">
        <div class="flex items-center justify-between w-full pr-8 pl-1">
          <div>
            <h2 class="text-[18px] font-semibold tracking-[-0.2px] text-v2-text-text-base">
              Appearance
            </h2>
            <p class="text-[12px] text-v2-text-text-muted mt-0.5">
              Customize your interface theme, colors, sound cues, and brand logo.
            </p>
          </div>
        </div>
      </DialogHeader>

      <DialogBody class="flex flex-col gap-6 py-2 px-6 flex-1 overflow-y-auto select-none pb-8">
        {/* 1. THEME SELECTION: System / Light / Dark Visual Cards */}
        <div class="flex flex-col gap-2.5">
          <label class="text-[13px] font-medium text-v2-text-text-base">Theme</label>

          <div class="grid grid-cols-3 gap-3.5">
            {/* System Card */}
            <button
              type="button"
              onClick={() => setScheme("system")}
              class="group flex flex-col items-center gap-2 text-left cursor-pointer transition-all"
            >
              <div
                class="w-full aspect-[16/10] rounded-[10px] overflow-hidden border-2 transition-all p-2.5 relative flex flex-col justify-between"
                classList={{
                  "border-v2-text-text-base shadow-sm ring-2 ring-v2-text-text-base/20": currentScheme() === "system",
                  "border-v2-border-border-base/70 hover:border-v2-border-border-base": currentScheme() !== "system",
                }}
                style={{
                  background: "linear-gradient(to right, #f4f4f5 50%, #18181b 50%)",
                }}
              >
                {/* Window Illustration: Split half light / half dark */}
                <div class="w-full h-full rounded-[6px] shadow-sm flex overflow-hidden border border-black/10">
                  {/* Left (Light side) */}
                  <div class="flex-1 bg-white p-2 flex flex-col gap-1.5 border-r border-[#e4e4e7]">
                    <div class="w-10 h-1.5 rounded-full bg-[#71717a]" />
                    <div class="w-14 h-1 rounded-full bg-[#e4e4e7]" />
                    <div class="w-12 h-1 rounded-full bg-[#e4e4e7]" />
                    <div class="mt-auto w-8 h-2 rounded-[3px] bg-[#2563eb]" />
                  </div>
                  {/* Right (Dark side) */}
                  <div class="flex-1 bg-[#27272a] p-2 flex flex-col gap-1.5">
                    <div class="w-10 h-1.5 rounded-full bg-[#a1a1aa]" />
                    <div class="w-14 h-1 rounded-full bg-[#3f3f46]" />
                    <div class="w-12 h-1 rounded-full bg-[#3f3f46]" />
                    <div class="mt-auto w-8 h-2 rounded-[3px] bg-[#00e5ff]" />
                  </div>
                </div>
              </div>
              <span
                class="text-[12px] font-medium transition-colors"
                classList={{
                  "text-v2-text-text-base font-semibold": currentScheme() === "system",
                  "text-v2-text-text-muted group-hover:text-v2-text-text-base": currentScheme() !== "system",
                }}
              >
                System
              </span>
            </button>

            {/* Light Card */}
            <button
              type="button"
              onClick={() => setScheme("light")}
              class="group flex flex-col items-center gap-2 text-left cursor-pointer transition-all"
            >
              <div
                class="w-full aspect-[16/10] rounded-[10px] overflow-hidden border-2 transition-all p-2.5 relative flex flex-col justify-between bg-[#f4f4f5]"
                classList={{
                  "border-v2-text-text-base shadow-sm ring-2 ring-v2-text-text-base/20": currentScheme() === "light",
                  "border-v2-border-border-base/70 hover:border-v2-border-border-base": currentScheme() !== "light",
                }}
              >
                <div class="w-full h-full rounded-[6px] bg-white shadow-sm p-2 flex flex-col gap-1.5 border border-[#e4e4e7]">
                  <div class="w-12 h-1.5 rounded-full bg-[#71717a]" />
                  <div class="w-16 h-1 rounded-full bg-[#e4e4e7]" />
                  <div class="w-14 h-1 rounded-full bg-[#e4e4e7]" />
                  <div class="mt-auto w-8 h-2 rounded-[3px] bg-[#2563eb]" />
                </div>
              </div>
              <span
                class="text-[12px] font-medium transition-colors"
                classList={{
                  "text-v2-text-text-base font-semibold": currentScheme() === "light",
                  "text-v2-text-text-muted group-hover:text-v2-text-text-base": currentScheme() !== "light",
                }}
              >
                Light
              </span>
            </button>

            {/* Dark Card */}
            <button
              type="button"
              onClick={() => setScheme("dark")}
              class="group flex flex-col items-center gap-2 text-left cursor-pointer transition-all"
            >
              <div
                class="w-full aspect-[16/10] rounded-[10px] overflow-hidden border-2 transition-all p-2.5 relative flex flex-col justify-between bg-[#18181b]"
                classList={{
                  "border-v2-text-text-base shadow-sm ring-2 ring-v2-text-text-base/20": currentScheme() === "dark",
                  "border-v2-border-border-base/70 hover:border-v2-border-border-base": currentScheme() !== "dark",
                }}
              >
                <div class="w-full h-full rounded-[6px] bg-[#27272a] shadow-sm p-2 flex flex-col gap-1.5 border border-[#3f3f46]">
                  <div class="w-12 h-1.5 rounded-full bg-[#a1a1aa]" />
                  <div class="w-16 h-1 rounded-full bg-[#3f3f46]" />
                  <div class="w-14 h-1 rounded-full bg-[#3f3f46]" />
                  <div class="mt-auto w-8 h-2 rounded-[3px] bg-[#00e5ff]" />
                </div>
              </div>
              <span
                class="text-[12px] font-medium transition-colors"
                classList={{
                  "text-v2-text-text-base font-semibold": currentScheme() === "dark",
                  "text-v2-text-text-muted group-hover:text-v2-text-text-base": currentScheme() !== "dark",
                }}
              >
                Dark
              </span>
            </button>
          </div>
        </div>

        {/* 2. CODE DIFF PREVIEW (Inspired by reference screenshot) */}
        <div class="rounded-[10px] border border-v2-border-border-base bg-[#0f1117] text-[#c9d1d9] font-mono text-[11.5px] leading-relaxed p-3 overflow-hidden shadow-inner">
          <div class="grid grid-cols-2 gap-3 divide-x divide-white/10">
            {/* Left side (Old config / baseline) */}
            <div class="flex flex-col gap-0.5">
              <div class="text-[#8b949e]">
                <span class="inline-block w-4 text-right mr-2 text-[#484f58]">1</span>
                <span class="text-[#ff7b72]">const</span> <span class="text-[#79c0ff]">themePreview</span>: <span class="text-[#d2a8ff]">ThemeConfig</span> = &#123;
              </div>
              <div class="bg-[#f85149]/15 text-[#ff7b72] px-1 rounded-[3px]">
                <span class="inline-block w-4 text-right mr-2 text-[#f85149]/60">2</span>
                &nbsp;surface: <span class="text-[#a5d6ff]">"sidebar"</span>,
              </div>
              <div class="bg-[#f85149]/15 text-[#ff7b72] px-1 rounded-[3px]">
                <span class="inline-block w-4 text-right mr-2 text-[#f85149]/60">3</span>
                &nbsp;accent: <span class="text-[#a5d6ff]">"{activeAccent()}"</span>,
              </div>
              <div class="bg-[#f85149]/15 text-[#ff7b72] px-1 rounded-[3px]">
                <span class="inline-block w-4 text-right mr-2 text-[#f85149]/60">4</span>
                &nbsp;contrast: <span class="text-[#79c0ff]">42</span>,
              </div>
              <div class="text-[#8b949e]">
                <span class="inline-block w-4 text-right mr-2 text-[#484f58]">5</span>
                &#125;;
              </div>
            </div>

            {/* Right side (New active config) */}
            <div class="flex flex-col gap-0.5 pl-3">
              <div class="text-[#8b949e]">
                <span class="inline-block w-4 text-right mr-2 text-[#484f58]">1</span>
                <span class="text-[#7ee787]">const</span> <span class="text-[#79c0ff]">themePreview</span>: <span class="text-[#d2a8ff]">ThemeConfig</span> = &#123;
              </div>
              <div class="bg-[#3fb950]/15 text-[#7ee787] px-1 rounded-[3px]">
                <span class="inline-block w-4 text-right mr-2 text-[#3fb950]/60">2</span>
                &nbsp;surface: <span class="text-[#a5d6ff]">"sidebar-elevated"</span>,
              </div>
              <div class="bg-[#3fb950]/15 text-[#7ee787] px-1 rounded-[3px]">
                <span class="inline-block w-4 text-right mr-2 text-[#3fb950]/60">3</span>
                &nbsp;accent: <span class="text-[#a5d6ff]">"{activeAccent()}"</span>,
              </div>
              <div class="bg-[#3fb950]/15 text-[#7ee787] px-1 rounded-[3px]">
                <span class="inline-block w-4 text-right mr-2 text-[#3fb950]/60">4</span>
                &nbsp;contrast: <span class="text-[#79c0ff]">68</span>,
              </div>
              <div class="text-[#8b949e]">
                <span class="inline-block w-4 text-right mr-2 text-[#484f58]">5</span>
                &#125;;
              </div>
            </div>
          </div>
        </div>

        {/* 3. SETTINGS CONTAINER: Grouped Rows Card */}
        <div class="rounded-[12px] border border-v2-border-border-base divide-y divide-v2-border-border-base bg-v2-background-bg-subtle/40 overflow-hidden">
          {/* Row: Theme Palette */}
          <div class="flex items-center justify-between px-4 py-3.5 gap-4">
            <div class="flex flex-col">
              <span class="text-[13px] font-medium text-v2-text-text-base">
                {currentScheme() === "light" ? "Light theme" : "Dark theme"}
              </span>
              <span class="text-[11px] text-v2-text-text-muted">
                Choose from community & default color themes
              </span>
            </div>
            <div class="flex items-center gap-2">
              <ButtonV2
                size="small"
                variant="ghost"
                onClick={copyConfig}
              >
                {previewCopied() ? "Copied!" : "Copy theme"}
              </ButtonV2>
              <SelectV2
                appearance="inline"
                options={themeOptions()}
                current={themeOptions().find((o) => o.id === theme.themeId())}
                value={(o) => o.id}
                label={(o) => o.name}
                onSelect={(o) => o && theme.setTheme(o.id)}
                placement="bottom-end"
              />
            </div>
          </div>

          {/* Row: Accent Color Picker */}
          <div class="flex items-center justify-between px-4 py-3.5 gap-4">
            <div class="flex flex-col">
              <span class="text-[13px] font-medium text-v2-text-text-base">Accent Color</span>
              <span class="text-[11px] text-v2-text-text-muted">
                Highlights, focus rings, and activity graph glow
              </span>
            </div>
            <div class="flex items-center gap-2">
              <For each={ACCENT_PRESETS}>
                {(preset) => (
                  <button
                    type="button"
                    title={preset.label}
                    onClick={() => selectAccent(preset.hex)}
                    class="w-6 h-6 rounded-full transition-transform cursor-pointer relative flex items-center justify-center"
                    style={{ background: preset.hex }}
                  >
                    <Show when={activeAccent() === preset.hex}>
                      <span class="w-2 h-2 rounded-full bg-white shadow-sm ring-1 ring-black/30" />
                    </Show>
                  </button>
                )}
              </For>
            </div>
          </div>

          {/* Row: App Logo / Icon Style (Requested: "app logo like this chatgpt") */}
          <div class="flex flex-col px-4 py-3.5 gap-2.5">
            <div class="flex items-center justify-between">
              <div class="flex flex-col">
                <span class="text-[13px] font-medium text-v2-text-text-base">App Logo & Brand Style</span>
                <span class="text-[11px] text-v2-text-text-muted">
                  Choose between ChatGPT style geometry, classic origami, or modern cyber marks
                </span>
              </div>
            </div>

            <div class="grid grid-cols-4 gap-2.5 pt-1">
              {/* Option 1: ChatGPT Swirl */}
              <button
                type="button"
                onClick={() => selectLogo("chatgpt")}
                class="flex flex-col items-center gap-1.5 p-2 rounded-[8px] border transition-all cursor-pointer text-center"
                classList={{
                  "border-v2-text-text-base bg-v2-fill-fill-base/10 shadow-sm": activeLogo() === "chatgpt",
                  "border-v2-border-border-base/70 hover:border-v2-border-border-base": activeLogo() !== "chatgpt",
                }}
              >
                <div class="w-8 h-8 flex items-center justify-center text-v2-text-text-base">
                  <LogoChatGPT class="w-6 h-6" />
                </div>
                <span class="text-[11px] font-medium text-v2-text-text-base">ChatGPT Style</span>
              </button>

              {/* Option 2: Classic TrapGaint */}
              <button
                type="button"
                onClick={() => selectLogo("classic")}
                class="flex flex-col items-center gap-1.5 p-2 rounded-[8px] border transition-all cursor-pointer text-center"
                classList={{
                  "border-v2-text-text-base bg-v2-fill-fill-base/10 shadow-sm": activeLogo() === "classic",
                  "border-v2-border-border-base/70 hover:border-v2-border-border-base": activeLogo() !== "classic",
                }}
              >
                <div class="w-8 h-8 flex items-center justify-center text-v2-text-text-base">
                  <LogoClassic class="w-6 h-6" />
                </div>
                <span class="text-[11px] font-medium text-v2-text-text-base">TrapGaint Classic</span>
              </button>

              {/* Option 3: Minimalist Pulse */}
              <button
                type="button"
                onClick={() => selectLogo("minimal")}
                class="flex flex-col items-center gap-1.5 p-2 rounded-[8px] border transition-all cursor-pointer text-center"
                classList={{
                  "border-v2-text-text-base bg-v2-fill-fill-base/10 shadow-sm": activeLogo() === "minimal",
                  "border-v2-border-border-base/70 hover:border-v2-border-border-base": activeLogo() !== "minimal",
                }}
              >
                <div class="w-8 h-8 flex items-center justify-center text-v2-text-text-base">
                  <LogoMinimal class="w-6 h-6" />
                </div>
                <span class="text-[11px] font-medium text-v2-text-text-base">Minimal Pulse</span>
              </button>

              {/* Option 4: Cyber Hex */}
              <button
                type="button"
                onClick={() => selectLogo("cyber")}
                class="flex flex-col items-center gap-1.5 p-2 rounded-[8px] border transition-all cursor-pointer text-center"
                classList={{
                  "border-v2-text-text-base bg-v2-fill-fill-base/10 shadow-sm": activeLogo() === "cyber",
                  "border-v2-border-border-base/70 hover:border-v2-border-border-base": activeLogo() !== "cyber",
                }}
              >
                <div class="w-8 h-8 flex items-center justify-center text-v2-text-text-base">
                  <LogoCyber class="w-6 h-6" />
                </div>
                <span class="text-[11px] font-medium text-v2-text-text-base">Cyber Hex</span>
              </button>
            </div>
          </div>

          {/* Row: Sound Effects Customization */}
          <div class="flex flex-col px-4 py-3.5 gap-3">
            <div class="flex items-center justify-between">
              <div class="flex flex-col">
                <span class="text-[13px] font-medium text-v2-text-text-base">Sound Effects</span>
                <span class="text-[11px] text-v2-text-text-muted">
                  Audio cues for agent activity, permission dialogs, and errors
                </span>
              </div>
              <Switch
                checked={settings.sounds.agentEnabled()}
                onChange={(enabled) => {
                  settings.sounds.setAgentEnabled(enabled)
                  settings.sounds.setPermissionsEnabled(enabled)
                  settings.sounds.setErrorsEnabled(enabled)
                }}
              />
            </div>

            <Show when={settings.sounds.agentEnabled()}>
              <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                {/* Agent Sound */}
                <div class="flex flex-col gap-1.5 p-2.5 rounded-[8px] bg-v2-fill-fill-base/5 border border-v2-border-border-base/50">
                  <span class="text-[11px] font-medium text-v2-text-text-muted">Agent Task Sound</span>
                  <div class="flex items-center gap-1.5">
                    <button
                      type="button"
                      title="Test sound"
                      onClick={() => playPreview(settings.sounds.agent())}
                      class="p-1 rounded hover:bg-v2-fill-fill-base/10 text-v2-text-text-base cursor-pointer"
                    >
                      <PlayIcon />
                    </button>
                    <SelectV2
                      appearance="inline"
                      options={soundSelectOptions}
                      current={soundSelectOptions.find((o) => o.id === settings.sounds.agent()) ?? noneSound}
                      value={(o) => o.id}
                      label={(o) => language.t(o.label)}
                      onSelect={(o) => o && settings.sounds.setAgent(o.id)}
                      placement="bottom-end"
                    />
                  </div>
                </div>

                {/* Permissions Sound */}
                <div class="flex flex-col gap-1.5 p-2.5 rounded-[8px] bg-v2-fill-fill-base/5 border border-v2-border-border-base/50">
                  <span class="text-[11px] font-medium text-v2-text-text-muted">Permission Prompt</span>
                  <div class="flex items-center gap-1.5">
                    <button
                      type="button"
                      title="Test sound"
                      onClick={() => playPreview(settings.sounds.permissions())}
                      class="p-1 rounded hover:bg-v2-fill-fill-base/10 text-v2-text-text-base cursor-pointer"
                    >
                      <PlayIcon />
                    </button>
                    <SelectV2
                      appearance="inline"
                      options={soundSelectOptions}
                      current={soundSelectOptions.find((o) => o.id === settings.sounds.permissions()) ?? noneSound}
                      value={(o) => o.id}
                      label={(o) => language.t(o.label)}
                      onSelect={(o) => o && settings.sounds.setPermissions(o.id)}
                      placement="bottom-end"
                    />
                  </div>
                </div>

                {/* Errors Sound */}
                <div class="flex flex-col gap-1.5 p-2.5 rounded-[8px] bg-v2-fill-fill-base/5 border border-v2-border-border-base/50">
                  <span class="text-[11px] font-medium text-v2-text-text-muted">Error Cue</span>
                  <div class="flex items-center gap-1.5">
                    <button
                      type="button"
                      title="Test sound"
                      onClick={() => playPreview(settings.sounds.errors())}
                      class="p-1 rounded hover:bg-v2-fill-fill-base/10 text-v2-text-text-base cursor-pointer"
                    >
                      <PlayIcon />
                    </button>
                    <SelectV2
                      appearance="inline"
                      options={soundSelectOptions}
                      current={soundSelectOptions.find((o) => o.id === settings.sounds.errors()) ?? noneSound}
                      value={(o) => o.id}
                      label={(o) => language.t(o.label)}
                      onSelect={(o) => o && settings.sounds.setErrors(o.id)}
                      placement="bottom-end"
                    />
                  </div>
                </div>
              </div>
            </Show>
          </div>

          {/* Row: Background & Foreground Info */}
          <div class="flex items-center justify-between px-4 py-3.5 gap-4">
            <span class="text-[13px] font-medium text-v2-text-text-base">Surface Tokens</span>
            <div class="flex items-center gap-3">
              <div class="flex items-center gap-1.5 text-[12px] font-mono text-v2-text-text-muted border border-v2-border-border-base px-2.5 py-1 rounded-full bg-v2-background-bg-base">
                <span class="w-2.5 h-2.5 rounded-full border border-black/20 bg-v2-background-bg-base" />
                <span>{currentScheme() === "light" ? "#FFFFFF" : "#0B0B0B"}</span>
              </div>
              <div class="flex items-center gap-1.5 text-[12px] font-mono text-v2-text-text-muted border border-v2-border-border-base px-2.5 py-1 rounded-full bg-v2-background-bg-base">
                <span class="w-2.5 h-2.5 rounded-full border border-black/20 bg-v2-text-text-base" />
                <span>{currentScheme() === "light" ? "#1A1C1F" : "#F8FAFC"}</span>
              </div>
            </div>
          </div>

          {/* Row: UI Font */}
          <div class="flex items-center justify-between px-4 py-3.5 gap-4">
            <div class="flex flex-col">
              <span class="text-[13px] font-medium text-v2-text-text-base">UI Font</span>
              <span class="text-[11px] text-v2-text-text-muted">Primary application typeface</span>
            </div>
            <div class="flex items-center gap-2">
              <SelectV2
                appearance="inline"
                options={[
                  { id: "", label: "System default" },
                  { id: "Inter, sans-serif", label: "Inter" },
                  { id: "Geist, sans-serif", label: "Geist" },
                  { id: "'SF Pro Display', sans-serif", label: "SF Pro" },
                ]}
                current={{
                  id: settings.appearance.uiFont() ?? "",
                  label: settings.appearance.uiFont() || "System default",
                }}
                value={(o) => o.id}
                label={(o) => o.label}
                onSelect={(o) => o && settings.appearance.setUIFont(o.id)}
                placement="bottom-end"
              />
            </div>
          </div>
        </div>
      </DialogBody>
    </Dialog>
  )
}
