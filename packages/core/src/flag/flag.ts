import { Config } from "effect"

export function truthy(key: string) {
  const value = process.env[key]?.toLowerCase()
  return value === "true" || value === "1"
}

const copy = process.env["TRAPGAINT_EXPERIMENTAL_DISABLE_COPY_ON_SELECT"]
const fff = process.env["TRAPGAINT_DISABLE_FFF"]

function enabledByExperimental(key: string) {
  return process.env[key] === undefined ? truthy("TRAPGAINT_EXPERIMENTAL") : truthy(key)
}

export const Flag = {
  OTEL_EXPORTER_OTLP_ENDPOINT: process.env["OTEL_EXPORTER_OTLP_ENDPOINT"],
  OTEL_EXPORTER_OTLP_HEADERS: process.env["OTEL_EXPORTER_OTLP_HEADERS"],

  TRAPGAINT_AUTO_HEAP_SNAPSHOT: truthy("TRAPGAINT_AUTO_HEAP_SNAPSHOT"),
  TRAPGAINT_GIT_BASH_PATH: process.env["TRAPGAINT_GIT_BASH_PATH"],
  TRAPGAINT_CONFIG: process.env["TRAPGAINT_CONFIG"],
  TRAPGAINT_CONFIG_CONTENT: process.env["TRAPGAINT_CONFIG_CONTENT"],
  TRAPGAINT_DISABLE_AUTOUPDATE: truthy("TRAPGAINT_DISABLE_AUTOUPDATE"),
  TRAPGAINT_ALWAYS_NOTIFY_UPDATE: truthy("TRAPGAINT_ALWAYS_NOTIFY_UPDATE"),
  TRAPGAINT_DISABLE_PRUNE: truthy("TRAPGAINT_DISABLE_PRUNE"),
  TRAPGAINT_DISABLE_TERMINAL_TITLE: truthy("TRAPGAINT_DISABLE_TERMINAL_TITLE"),
  TRAPGAINT_SHOW_TTFD: truthy("TRAPGAINT_SHOW_TTFD"),
  TRAPGAINT_DISABLE_AUTOCOMPACT: truthy("TRAPGAINT_DISABLE_AUTOCOMPACT"),
  TRAPGAINT_DISABLE_MODELS_FETCH: truthy("TRAPGAINT_DISABLE_MODELS_FETCH"),
  TRAPGAINT_DISABLE_MOUSE: truthy("TRAPGAINT_DISABLE_MOUSE"),
  TRAPGAINT_FAKE_VCS: process.env["TRAPGAINT_FAKE_VCS"],
  TRAPGAINT_SERVER_PASSWORD: process.env["TRAPGAINT_SERVER_PASSWORD"],
  TRAPGAINT_SERVER_USERNAME: process.env["TRAPGAINT_SERVER_USERNAME"],
  TRAPGAINT_DISABLE_FFF: fff === undefined ? process.platform === "win32" : truthy("TRAPGAINT_DISABLE_FFF"),

  // Experimental
  TRAPGAINT_EXPERIMENTAL_FILEWATCHER: Config.boolean("TRAPGAINT_EXPERIMENTAL_FILEWATCHER").pipe(
    Config.withDefault(false),
  ),
  TRAPGAINT_EXPERIMENTAL_DISABLE_FILEWATCHER: Config.boolean("TRAPGAINT_EXPERIMENTAL_DISABLE_FILEWATCHER").pipe(
    Config.withDefault(false),
  ),
  TRAPGAINT_EXPERIMENTAL_DISABLE_COPY_ON_SELECT:
    copy === undefined ? process.platform === "win32" : truthy("TRAPGAINT_EXPERIMENTAL_DISABLE_COPY_ON_SELECT"),
  TRAPGAINT_MODELS_URL: process.env["TRAPGAINT_MODELS_URL"],
  TRAPGAINT_MODELS_PATH: process.env["TRAPGAINT_MODELS_PATH"],
  TRAPGAINT_DB: process.env["TRAPGAINT_DB"],

  TRAPGAINT_WORKSPACE_ID: process.env["TRAPGAINT_WORKSPACE_ID"],
  TRAPGAINT_EXPERIMENTAL_WORKSPACES: enabledByExperimental("TRAPGAINT_EXPERIMENTAL_WORKSPACES"),

  // Evaluated at access time (not module load) because tests, the CLI, and
  // external tooling set these env vars at runtime.
  get TRAPGAINT_DISABLE_PROJECT_CONFIG() {
    return truthy("TRAPGAINT_DISABLE_PROJECT_CONFIG")
  },
  get TRAPGAINT_DISABLE_SYSTEM_CONTEXT() {
    return truthy("TRAPGAINT_DISABLE_SYSTEM_CONTEXT")
  },
  get TRAPGAINT_EXPERIMENTAL_REFERENCES() {
    return enabledByExperimental("TRAPGAINT_EXPERIMENTAL_REFERENCES")
  },
  get TRAPGAINT_TUI_CONFIG() {
    return process.env["TRAPGAINT_TUI_CONFIG"]
  },
  get TRAPGAINT_CONFIG_DIR() {
    return process.env["TRAPGAINT_CONFIG_DIR"]
  },
  get TRAPGAINT_PURE() {
    return truthy("TRAPGAINT_PURE")
  },
  get TRAPGAINT_PERMISSION() {
    return process.env["TRAPGAINT_PERMISSION"]
  },
  get TRAPGAINT_PLUGIN_META_FILE() {
    return process.env["TRAPGAINT_PLUGIN_META_FILE"]
  },
  get TRAPGAINT_CLIENT() {
    return process.env["TRAPGAINT_CLIENT"] ?? "cli"
  },
}
