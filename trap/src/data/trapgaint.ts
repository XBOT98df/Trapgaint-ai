export interface DesktopScreen {
  id: string;
  label: string;
  shortLabel: string;
  title: string;
  caption: string;
  image: string;
  shortcut?: string;
}

export interface ExtensionItem {
  name: string;
  kind: "Plugin" | "MCP" | "Skill" | "Subagent" | "Rule" | "Command" | "Hook";
  slug: string;
  summary: string;
  configSnippet: string;
}

export interface DocEntry {
  slug: string;
  title: string;
  category: string;
  summary: string;
  sections: {
    heading: string;
    body: string[];
    links?: {
      label: string;
      target: "apk" | "changelog" | "download" | "config" | "tui";
    }[];
    code?: {
      filename: string;
      content: string;
    };
    table?: {
      headers: string[];
      rows: string[][];
    };
  }[];
}

export const DESKTOP_SCREENS: DesktopScreen[] = [
  {
    id: "workspace",
    label: "Project workspace",
    shortLabel: "Workspace",
    title: "Checkout validation with test results and a side-by-side code review",
    caption:
      "Follow the agent’s work in chat and review the changes alongside it. Here, the agent checks for an empty cart before charging the customer and runs the checkout tests.",
    image: "/screenshots/screen-home.png",
  },
  {
    id: "planmode",
    label: "Agent and Plan",
    shortLabel: "Plan",
    title: "Plan a change before editing",
    caption:
      "Use Plan to inspect the project and propose an approach. Switch to Agent when you’re ready to make changes.",
    image: "/screenshots/screen-planmode.png",
  },
  {
    id: "models",
    label: "Model selector",
    shortLabel: "Models",
    title: "Model selector with reasoning options",
    caption:
      "Switch models from the chat composer. For models that support reasoning, choose how much effort to spend on the next task.",
    image: "/screenshots/screen-models.png",
  },
  {
    id: "providers",
    label: "Model providers",
    shortLabel: "Providers",
    title: "Connect a model provider",
    caption:
      "Choose a provider in Settings, or add a compatible endpoint with its base URL and model details. Select your model in the chat composer.",
    image: "/screenshots/screen-providers.png",
  },
  {
    id: "agents",
    label: "Agent controls",
    shortLabel: "Agents",
    title: "Choose how follow-ups work",
    caption:
      "Use Steer to guide a running task at its next turn, or Queue to hold a message until the agent finishes. Choose how much detail to show for tool calls.",
    image: "/screenshots/screen-agents.png",
  },
  {
    id: "mcp",
    label: "Apps & MCP",
    shortLabel: "Apps & MCP",
    title: "Connect tools to a workspace",
    caption:
      "Add a local process or remote MCP server to your project configuration. Open Apps & MCP to check the connection and choose which servers to enable.",
    image: "/screenshots/screen-mcp.png",
  },
  {
    id: "palette",
    label: "Command palette",
    shortLabel: "Palette",
    title: "Find a command",
    caption:
      "Open the command palette to find an action or its keyboard shortcut. You can also open a project with ⌘/Ctrl+O and toggle the sidebar with ⌘/Ctrl+B.",
    image: "/screenshots/screen-palette.png",
    shortcut: "⌘/Ctrl+K",
  },
  {
    id: "customize",
    label: "Customize",
    shortLabel: "Marketplace",
    title: "Marketplace with featured integrations and plugins",
    caption:
      "Open Customize to browse plugins, tools, skills, and project rules. Filter by category or search for an integration by name.",
    image: "/screenshots/screen-customize.png",
  },
  {
    id: "automations",
    label: "Automations",
    shortLabel: "Automations",
    title: "Repeat common tasks",
    caption:
      "Save repeatable work as commands or skills. Experimental local schedules can deliver prompts while TrapGaint is running when scheduling is enabled.",
    image: "/screenshots/screen-automations.png",
  },
  {
    id: "settings",
    label: "Desktop preferences",
    shortLabel: "Settings",
    title: "Set up your desktop app",
    caption:
      "Open General settings to change the app language, choose a terminal shell, and check for updates.",
    image: "/screenshots/screen-settings.png",
  },
];

export const DOWNLOAD_TARGETS = [
  {
    platform: "macOS",
    arch: "Apple silicon",
    summary: "TrapGaint Desktop for coding sessions, providers, tools, and workspace settings.",
    icon: "apple" as const,
    fileName: "trapgaint-desktop-mac-arm64.dmg",
    action: "Download for macOS",
  },
  {
    platform: "Windows",
    arch: "x64",
    summary: "TrapGaint Desktop with multi-provider sessions, agents, MCP, and Skills.",
    icon: "windows" as const,
    fileName: "trapgaint-desktop-win-x64.exe",
    action: "Download for Windows",
  },
  {
    platform: "Android",
    arch: "ARM64",
    summary: "Open the APK on your Android device to install TrapGaint. Check for updates in Settings.",
    icon: "phone" as const,
    fileName: "trapgaint-android-arm64.apk",
    action: "Download Android APK",
  },
];

export const EXTENSION_CATALOG: ExtensionItem[] = [
  {
    name: "Local plugin hook",
    kind: "Plugin",
    slug: "local-plugin",
    summary: "Load a project plugin from .trapgaint/plugins. These modules run with the app, so review their code before use.",
    configSnippet: `export const SessionLog = async () => ({
  event: async ({ event }) => {
    console.info("TrapGaint event:", event.type)
  },
})`,
  },
  {
    name: "MCP server",
    kind: "MCP",
    slug: "mcp-server",
    summary: "Configure a local or remote MCP server in trapgaint.jsonc. Replace the example URL with a server you trust.",
    configSnippet: `{
  "mcp": {
    "my-server": {
      "type": "remote",
      "url": "https://your-server.example/mcp",
      "enabled": false
    }
  }
}`,
  },
  {
    name: "Release notes skill",
    kind: "Skill",
    slug: "release-notes-skill",
    summary: "Add reusable task instructions in a SKILL.md file under .trapgaint/skills.",
    configSnippet: `---
name: release-notes
description: Summarize project changes for a release
---

# Release notes
Review the current changes and group them by user impact.`,
  },
  {
    name: "Review subagent",
    kind: "Subagent",
    slug: "review-subagent",
    summary: "Describe a project-specific agent in .trapgaint/agents. Review its permissions before delegating work.",
    configSnippet: `---
mode: subagent
description: Review a change for correctness risks
---

Inspect the diff and related tests.
Report findings with file and line references.`,
  },
  {
    name: "Project instructions",
    kind: "Rule",
    slug: "project-instructions",
    summary: "Keep repository guidance in AGENTS.md so it can be reviewed and versioned with the project.",
    configSnippet: `# AGENTS.md
- Read the package instructions before editing.
- Run the relevant checks for changed code.
- Summarize what you tested.`,
  },
  {
    name: "Reusable command",
    kind: "Command",
    slug: "reusable-command",
    summary: "Add a Markdown prompt in .trapgaint/commands, then invoke it by name in a chat.",
    configSnippet: `---
description: Review test coverage for this change
---

Inspect the current diff and related tests.
List gaps and suggest focused tests.`,
  },
  {
    name: "Session event hook",
    kind: "Hook",
    slug: "session-event-hook",
    summary: "Use a plugin event hook for session events. Plugins run inside the app process, so only use code you trust.",
    configSnippet: `export const SessionEvent = async () => ({
  event: async ({ event }) => {
    if (event.type === "session.created") {
      console.info("Session started")
    }
  },
})`,
  },
];

export const DOC_ENTRIES: DocEntry[] = [
  {
    slug: "intro",
    title: "Install TrapGaint",
    category: "Getting Started",
    summary: "Download a current desktop or Android release, connect a provider, and start a workspace session.",
    sections: [
      {
        heading: "Choose the installer for your device",
        body: [
          "Choose the disk image (.dmg) for an Apple silicon Mac, the installer (.exe) for Windows x64, or the APK for an ARM64 Android device.",
          "Open the macOS disk image and move TrapGaint to Applications. Run the Windows installer and follow its prompts. On Android, open the APK and approve installation. Android may ask you to allow installs from the app or browser that opened the file.",
        ],
        links: [
          { label: "Download TrapGaint", target: "download" },
          { label: "View all releases", target: "changelog" },
        ],
      },
      {
        heading: "Start a workspace session",
        body: [
          "Open a project or workspace, connect a model provider in Settings, create a chat, and choose a model. Type a request in the composer. Use the agent selector to switch between Build and Plan.",
          "The app uses the connected TrapGaint server. If it cannot reach its local server, check the connection status shown in the app before retrying.",
        ],
      },
      {
        heading: "Try your first task",
        body: [
          "Ask Plan to trace how a feature works and list the files you would need to change. Review the plan, switch to Build, and ask for a small change and a test. Check the resulting diff and test output before you accept the change.",
        ],
      },
    ],
  },
  {
    slug: "sessions",
    title: "Sessions & Workspaces",
    category: "Getting Started",
    summary: "Create workspace chats and understand how follow-up messages are delivered to a running session.",
    sections: [
      {
        heading: "Create a session",
        body: [
          "Open a workspace and choose New Chat. Select a model and agent, then enter your prompt in the composer. Use the sidebar to return to another session in that workspace.",
          "A session keeps its conversation history and tool results so the app can show the interaction as it progresses.",
        ],
      },
      {
        heading: "Choose how follow-ups are delivered",
        body: [
          "Open Settings → Agents and choose the follow-up behavior. Choose Steer to give the agent new instructions on its next turn. Choose Queue to let it finish the current task before it starts your follow-up.",
          "If a reply takes a while, check the session status before sending the same request again.",
        ],
      },
      {
        heading: "Keep sessions organized",
        body: [
          "Use separate sessions for work that needs different context. Attach relevant files or workspace references through the composer, and review the transcript before asking the agent to continue.",
        ],
      },
    ],
  },
  {
    slug: "android",
    title: "Android App",
    category: "Platforms",
    summary: "Install the ARM64 APK, check for updates, and approve Android’s installer when applying an update.",
    sections: [
      {
        heading: "Install the Android app",
        body: [
          "Tap Download Android APK below to get the latest stable build for ARM64 devices. Open the downloaded file. If Android asks, allow installs from the app that opened the file, then confirm installation.",
          "The app runs its local service on the device and connects the interface to it over loopback. The updater checks the package, version, file size, digest, and signer before installation.",
        ],
        links: [
          { label: "Download Android APK", target: "apk" },
          { label: "View all releases", target: "changelog" },
        ],
      },
      {
        heading: "Check and install updates",
        body: [
          "Open Settings → General → Updates and choose Check now. When an update is available, TrapGaint downloads and verifies the APK before offering installation.",
          "If Android requires install permission, enable installs from TrapGaint in system settings and return to the app. Tap Install again to reopen the installer. Android still asks you to confirm the installation.",
        ],
      },
    ],
  },
  {
    slug: "config",
    title: "Configuration files",
    category: "Getting Started",
    summary: "Set project defaults in trapgaint.json or trapgaint.jsonc. Use the configuration schema to check keys and values in your editor.",
    sections: [
      {
        heading: "Add project settings",
        body: [
          "Create trapgaint.jsonc in the project root, or edit the configuration file already there. The example below asks for approval before the agent changes files or runs shell commands.",
          "The $schema field gives compatible editors a list of valid settings. You can commit project defaults for your team. Keep API keys and personal settings out of shared files.",
        ],
        code: {
          filename: "trapgaint.jsonc",
          content: '{\n  "$schema": "https://trapgaint.bond/config.json",\n  "permission": {\n    "edit": "ask",\n    "bash": "ask"\n  }\n}',
        },
        links: [{ label: "View the configuration schema", target: "config" }],
      },
      {
        heading: "Configure the terminal interface",
        body: [
          "If you use the terminal interface, place its theme, scrolling preferences, and keybindings in tui.json. Its schema covers those terminal settings. In the desktop app, use Settings → Appearance to change the theme.",
        ],
        code: {
          filename: "tui.json",
          content: '{\n  "$schema": "https://trapgaint.bond/tui.json",\n  "scroll_speed": 3\n}',
        },
        links: [{ label: "View the terminal schema", target: "tui" }],
      },
    ],
  },
  {
    slug: "agents",
    title: "Agents & Permissions",
    category: "Core Concepts",
    summary: "Choose a primary agent, delegate focused tasks, and configure tool permissions with allow, ask, or deny rules.",
    sections: [
      {
        heading: "Built-in agents",
        body: [
          "Build is the default primary agent and uses tools according to its configured permissions. Plan is a primary planning mode that denies edit tools, with exceptions for plan notes. General is a task-oriented subagent. Explore is a search-oriented subagent with a narrower tool set, but its exact access still follows active permissions and runtime configuration.",
          "Switch primary agents with the agent selector. Mention a subagent by name to delegate a focused task. Custom agent files and settings can change descriptions and permissions.",
        ],
        table: {
          headers: ["Agent", "Role", "What to expect"],
          rows: [
            ["build", "Primary", "Runs tools according to configured permissions"],
            ["plan", "Primary", "Planning mode that denies ordinary edit tools"],
            ["general", "Subagent", "General-purpose research and multi-step tasks"],
            ["explore", "Subagent", "Codebase search with a narrower tool set"],
          ],
        },
      },
      {
        heading: "Permission decisions",
        body: [
          "Permission rules use allow, ask, and deny. When a rule requires approval, the app can ask you to allow an action once, allow future matching requests, or reject it.",
          "Rules can be configured globally, per workspace, and per agent. Review the effective settings before enabling broad auto-approval. Plan mode has its own edit restrictions and can still write designated plan notes.",
        ],
      },
      {
        heading: "Configure agent access",
        body: [
          "Start with the smallest tool access a custom agent needs. Keep file and shell actions at ask or deny when the agent should only inspect a workspace. Store custom agent definitions under .trapgaint/agent/ or .trapgaint/agents/.",
        ],
        code: {
          filename: ".trapgaint/agents/reviewer.md",
          content: '---\ndescription: Reviews changes without editing files\nmode: subagent\npermission:\n  edit: deny\n---\n\nReview the current changes. Report risks and suggest tests without modifying files.',
        },
      },
    ],
  },
  {
    slug: "rules",
    title: "Workspace Rules",
    category: "Customization",
    summary: "Use AGENTS.md to give TrapGaint project guidance that is loaded as workspace context.",
    sections: [
      {
        heading: "Add project instructions",
        body: [
          "Create AGENTS.md at the repository root for guidance that applies across the project. You can also place one in a subdirectory. TrapGaint searches from the active directory up to the worktree root and loads the matching instruction files.",
          "Keep instructions concrete and maintainable. Document commands that work, architectural boundaries, and conventions that are difficult to infer. Remove claims that no longer match the repository.",
        ],
        code: {
          filename: "AGENTS.md",
          content: '## Project conventions\n- Run checks from the package that owns the code.\n- Preserve public API compatibility unless a task calls for a change.\n- Keep generated files in sync with their source.',
        },
      },
      {
        heading: "User-wide instructions",
        body: [
          "Personal instructions can live in the global TrapGaint config directory. Project instructions are scoped to the current worktree. Global instructions apply across workspaces.",
          "AGENTS.md guides the agent. It does not replace tool permissions, workspace boundaries, or your approval of sensitive actions.",
        ],
      },
    ],
  },
  {
    slug: "commands",
    title: "Slash Commands",
    category: "Customization",
    summary: "Save recurring prompts as Markdown commands and run them from the session composer with /name.",
    sections: [
      {
        heading: "Create a project command",
        body: [
          "Create a Markdown file inside .trapgaint/command/ or .trapgaint/commands/. Its filename becomes the slash command name. Global commands can live in ~/.config/trapgaint/command/ or ~/.config/trapgaint/commands/.",
          "Optional YAML frontmatter can set a description, agent, model, or variant. Put the reusable prompt in the Markdown body and invoke it from the composer as /name. Review command files before use. A command expands into a prompt and can also run embedded shell commands.",
        ],
        code: {
          filename: ".trapgaint/commands/review.md",
          content: '---\ndescription: Review the current changes\nagent: build\n---\n\nReview the current diff for correctness, regressions, and missing tests.\nFocus on: $ARGUMENTS',
        },
      },
      {
        heading: "Pass command arguments",
        body: [
          "Use $ARGUMENTS for all text supplied after the command. Use $1, $2, and later numbered placeholders for positional values.",
          "TrapGaint also includes /init to help create or update AGENTS.md and /review to review changes. CLI commands such as trapgaint serve are separate from composer slash commands.",
        ],
      },
    ],
  },
  {
    slug: "themes",
    title: "Themes & Appearance",
    category: "Customization",
    summary: "Choose a bundled color theme and set whether TrapGaint follows the system, light, or dark color scheme.",
    sections: [
      {
        heading: "Change appearance",
        body: [
          "Open Settings → Appearance. In the classic layout, look under General. Choose a theme palette, then select System, Light, or Dark for the color scheme. System follows the device appearance. Light and Dark select a mode directly.",
          "Theme and color-scheme selections are saved as app preferences. They do not change the workspace or repository files.",
        ],
      },
      {
        heading: "Theme files",
        body: [
          "A desktop theme definition contains an ID, display name, and separate light and dark palettes. The application includes bundled themes. A theme can include overrides in addition to its base palette.",
          "When creating or modifying a theme in the source workspace, use the theme schema and an existing theme file as the reference. Verify both modes in the application before sharing the file.",
        ],
        code: {
          filename: "packages/ui/src/theme/themes/example.json",
          content: '{\n  "name": "Example theme",\n  "id": "example",\n  "light": { "palette": { "neutral": "#ffffff", "ink": "#1a1a1a", "primary": "#3b7dd8", "success": "#16c64f", "warning": "#d68c27", "error": "#d1383d", "info": "#318795" } },\n  "dark": { "palette": { "neutral": "#171717", "ink": "#f5f5f5", "primary": "#8ab4f8", "success": "#2cdd68", "warning": "#e0a23a", "error": "#ef5257", "info": "#53a3b2" } }\n}',
        },
      },
    ],
  },
  {
    slug: "runtime",
    title: "Sessions & Runtime",
    category: "Architecture",
    summary: "Learn how durable session inputs, provider turns, and context updates fit together in the TrapGaint runtime.",
    sections: [
      {
        heading: "Admitted prompts and execution",
        body: [
          "A submitted prompt is recorded as a durable session input before execution is scheduled. The session runner promotes input into the visible conversation at a safe provider-turn boundary, then invokes the model and settles tool results before continuing.",
          "Steer input is considered during an active drain. Queue input remains pending until the session would otherwise become idle. A process restart does not automatically replay unfinished provider work, avoiding unexpected duplicate model calls.",
        ],
      },
      {
        heading: "Context updates",
        body: [
          "The runtime collects system context from sources such as workspace instructions and agent configuration. It persists a context snapshot for the session and reconciles changes at provider-turn boundaries, so changes do not rewrite a provider request that is already in flight.",
          "The local runner coordinates work by session ID. Each session is serialized locally, while separate sessions may progress concurrently. Event replay and session execution ownership are separate concerns.",
        ],
      },
    ],
  },
  {
    slug: "providers",
    title: "Providers & Models",
    category: "Models",
    summary: "Connect a provider in Settings and select a model available to the credentials or sign-in you configured.",
    sections: [
      {
        heading: "Connect a provider",
        body: [
          "Choose Log In or Sign Up in TrapGaint, then enter your email in your browser. Enter the six-digit code from your inbox within five minutes. Before approving the desktop connection, check that the device code in your browser matches the one in the app.",
          "When you return, use the same email address to access your balance.",
          "Each verified email gets $10 in daily Pulse credits shared across your devices. Check Settings → Account for your balance. Credits reset at midnight UTC.",
          "For other models, open Settings → Providers and select a connection method offered for the provider. You can use a sign-in integration, an API key, existing environment credentials, or a compatible custom endpoint.",
          "After connecting, use the model picker in the composer to choose from models returned by that provider. Your provider account determines which models and features are available.",
        ],
      },
      {
        heading: "Use a custom endpoint",
        body: [
          "Custom provider settings are intended for compatible API endpoints. Follow the endpoint's documentation for its base URL, authentication, and model identifiers. Do not commit API keys or copy them into prompts, repository instructions, or public examples.",
          "If a model is missing, check the provider connection, account access, and model identifier. A catalog icon or website example does not guarantee access to every model.",
        ],
      },
    ],
  },
  {
    slug: "plugins",
    title: "Plugins & Hooks",
    category: "Extensibility",
    summary: "Extend TrapGaint with configured packages or local plugin files that register hooks and tools.",
    sections: [
      {
        heading: "Configure a plugin",
        body: [
          "The app harness loads plugins configured for the runtime. The current app configuration uses the plugin array for package names and local plugin paths. Local TypeScript or JavaScript plugins can be discovered under .trapgaint/plugin/ or .trapgaint/plugins/.",
          "Plugins run with the authority available to the host process. Review code and package provenance before enabling a plugin, especially one that changes tool arguments, environment variables, or permission decisions.",
        ],
        code: {
          filename: "trapgaint.json",
          content: '{\n  "plugin": ["example-plugin", "./.trapgaint/plugins/local.ts"]\n}',
        },
      },
      {
        heading: "Register a hook",
        body: [
          "A plugin exports a function that returns the hooks it needs. For example, tool.execute.before can inspect a tool call before execution. Hooks run inside the host process and should be small, predictable, and safe to retry.",
        ],
        code: {
          filename: ".trapgaint/plugins/example.ts",
          content: 'import type { Plugin } from "@trapgaint-ai/plugin"\n\nexport default (async () => ({\n  "tool.execute.before": async (input, output) => {\n    if (input.tool === "bash") {\n      // Apply only a deliberate, tested policy here.\n    }\n  },\n})) satisfies Plugin',
        },
      },
    ],
  },
  {
    slug: "mcp-servers",
    title: "MCP Servers",
    category: "Extensibility",
    summary: "Connect local Model Context Protocol processes and remote MCP endpoints for tools or data sources.",
    sections: [
      {
        heading: "Configure a local server",
        body: [
          "In the current app configuration, mcp is keyed by server name. A local server requires a command array. Optional fields can set its working directory, environment, enabled state, and request timeout.",
          "Open Settings → Apps & MCP to inspect configured connections and toggle a server for the current workspace. A connection can remain unavailable if its command, credentials, or remote service is not ready.",
        ],
        code: {
          filename: "trapgaint.jsonc",
          content: '{\n  "mcp": {\n    "playwright": {\n      "type": "local",\n      "command": ["npx", "-y", "@playwright/mcp"],\n      "enabled": true\n    },\n    "issue-tracker": {\n      "type": "remote",\n      "url": "https://mcp.example.com/",\n      "enabled": true,\n      "headers": { "Authorization": "Bearer {env:MCP_TOKEN}" }\n    }\n  }\n}',
        },
      },
      {
        heading: "Protect credentials and access",
        body: [
          "Remote headers can use {env:NAME} or {file:path} interpolation. Keep secrets outside committed config and restrict which tools and data sources an agent can access through its permission rules.",
          "Only enable an MCP server after checking its source and permissions. Treat tools returned by a server as external capabilities that may read or change data.",
        ],
      },
    ],
  },
  {
    slug: "skills",
    title: "Agent Skills",
    category: "Extensibility",
    summary: "Package reusable task instructions in a SKILL.md file that the agent can load when relevant.",
    sections: [
      {
        heading: "Create a skill",
        body: [
          "Create a folder for the skill and place a SKILL.md file in it. Include YAML frontmatter with a name and a short description explaining what the skill does and when it should be used.",
          "Project skills can be discovered under .trapgaint/skill/ or .trapgaint/skills/. The runtime also scans compatible Claude and Agents skill directories. Additional local paths and remote skill indexes can be configured where supported by the installed runtime.",
        ],
        code: {
          filename: ".trapgaint/skills/git-release/SKILL.md",
          content: '---\nname: git-release\ndescription: Use when preparing a release or writing release notes.\n---\n\n# Release checklist\n- Check the version and release notes.\n- Run the documented package checks.\n- Confirm the release assets before publishing.',
        },
      },
      {
        heading: "Keep skills focused",
        body: [
          "Describe the task and activation conditions concretely. Keep each skill scoped to one reusable workflow, and reference workspace files instead of duplicating long documentation.",
          "A skill supplies instructions. It does not grant the tools or permissions required to perform those instructions.",
        ],
      },
    ],
  },
  {
    slug: "sdk",
    title: "TypeScript Client & SDK",
    category: "Developers",
    summary: "The repository contains a typed Promise client, an Effect client, and an embedded server composition for in-process consumers.",
    sections: [
      {
        heading: "Connect with the HTTP client",
        body: [
          "The client package is generated from the server HTTP API. It exposes typed groups for sessions, messages, providers, permissions, files, commands, skills, events, and other endpoints. The Promise entrypoint uses fetch. The /effect entrypoint uses an Effect HTTP client.",
          "The client package is marked private in this repository. Confirm package access and release guidance before adding it to an external application.",
        ],
        code: {
          filename: "TypeScript",
          content: 'import { TrapGaint } from "@trapgaint-ai/client"\n\nconst client = TrapGaint.make({ baseUrl: "http://127.0.0.1:4096" })\nconst session = await client.sessions.create({\n  location: { directory: "/workspace" },\n})\n\nconsole.log(session)',
        },
      },
      {
        heading: "Use the embedded server composition",
        body: [
          "The private @trapgaint-ai/sdk-next workspace package composes Client, Core, and Server for in-process consumers. It runs the assembled HTTP router in memory without opening a network listener. Scope and lifecycle management belong to the host application.",
          "Prefer the generated client for network requests. Use embedded composition only when your application intentionally owns the server runtime and its resource lifecycle.",
        ],
        links: [{ label: "Read the app changelog", target: "changelog" }],
      },
    ],
  },
];
