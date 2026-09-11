<p align="center">
  <a href="https://trapgaint.studio">
    <picture>
      <source srcset="packages/console/app/src/asset/logo-ornate-dark.svg" media="(prefers-color-scheme: dark)">
      <source srcset="packages/console/app/src/asset/logo-ornate-light.svg" media="(prefers-color-scheme: light)">
      <img src="packages/console/app/src/asset/logo-ornate-light.svg" alt="TrapGaint logo">
    </picture>
  </a>
</p>
<p align="center">The AI coding agent for your terminal.</p>
<p align="center">
  <a href="https://trapgaint.studio/discord"><img alt="Discord" src="https://img.shields.io/discord/1391832426048651334?style=flat-square&label=discord" /></a>
  <a href="https://www.npmjs.com/package/trapgaint-ai"><img alt="npm" src="https://img.shields.io/npm/v/trapgaint-ai?style=flat-square" /></a>
  <a href="https://github.com/anomalyco/trapgaint/actions/workflows/publish.yml"><img alt="Build status" src="https://img.shields.io/github/actions/workflow/status/anomalyco/trapgaint/publish.yml?style=flat-square&branch=dev" /></a>
</p>

[![TrapGaint Terminal UI](packages/web/src/assets/lander/screenshot.png)](https://trapgaint.studio)

---

### Installation

```bash
# YOLO
curl -fsSL https://trapgaint.studio/install | bash

# Package managers
npm i -g trapgaint-ai@latest        # or bun/pnpm/yarn
scoop install trapgaint             # Windows
choco install trapgaint             # Windows
brew install anomalyco/tap/trapgaint # macOS and Linux (recommended, always up to date)
brew install trapgaint              # macOS and Linux (official brew formula, updated less)
sudo pacman -S trapgaint            # Arch Linux (Stable)
paru -S trapgaint-bin               # Arch Linux (Latest from AUR)
mise use -g trapgaint               # Any OS
nix run nixpkgs#trapgaint           # or github:anomalyco/trapgaint for latest dev branch
```

> [!TIP]
> Remove versions older than 0.1.x before installing.

### Desktop App (BETA)

TrapGaint is also available as a desktop application. Download directly from the [releases page](https://github.com/anomalyco/trapgaint/releases) or [trapgaint.studio/download](https://trapgaint.studio/download).

| Platform              | Download                            |
| --------------------- | ----------------------------------- |
| macOS (Apple Silicon) | `trapgaint-desktop-mac-arm64.dmg`   |
| macOS (Intel)         | `trapgaint-desktop-mac-x64.dmg`     |
| Windows               | `trapgaint-desktop-windows-x64.exe` |
| Linux                 | `.deb`, `.rpm`, or `.AppImage`      |

```bash
# macOS (Homebrew)
brew install --cask trapgaint-desktop
# Windows (Scoop)
scoop bucket add extras; scoop install extras/trapgaint-desktop
```

#### Installation Directory

The install script respects the following priority order for the installation path:

1. `$TRAPGAINT_INSTALL_DIR` - Custom installation directory
2. `$XDG_BIN_DIR` - XDG Base Directory Specification compliant path
3. `$HOME/bin` - Standard user binary directory (if it exists or can be created)
4. `$HOME/.trapgaint/bin` - Default fallback

```bash
# Examples
TRAPGAINT_INSTALL_DIR=/usr/local/bin curl -fsSL https://trapgaint.studio/install | bash
XDG_BIN_DIR=$HOME/.local/bin curl -fsSL https://trapgaint.studio/install | bash
```

### Agents

TrapGaint includes two built-in agents you can switch between with the `Tab` key.

- **build** - Default, full-access agent for development work
- **plan** - Read-only agent for analysis and code exploration
  - Denies file edits by default
  - Asks permission before running bash commands
  - Ideal for exploring unfamiliar codebases or planning changes

Also included is a **general** subagent for complex searches and multistep tasks.
This is used internally and can be invoked using `@general` in messages.

Learn more about [agents](https://trapgaint.studio/docs/agents).

### Documentation

For more info on how to configure TrapGaint, [**head over to our docs**](https://trapgaint.studio/docs).

### Contributing

If you're interested in contributing to TrapGaint, please read our [contributor guide](./AGENTS.md) before submitting a pull request.

### Building on TrapGaint

If you are working on a project that's related to TrapGaint and is using "trapgaint" as part of its name, for example "trapgaint-dashboard" or "trapgaint-mobile", please add a note to your README to clarify that it is not built by the TrapGaint team and is not affiliated with us in any way.

---

**Join our community** [Discord](https://discord.gg/opencode) | [X.com](https://x.com/opencode)
