import { describe, expect, test } from "bun:test"
import path from "path"
import { Shell } from "@trapgaint-ai/core/shell"
import { FSUtil } from "@trapgaint-ai/core/fs-util"
import { which } from "@trapgaint-ai/core/util/which"
import { tmpdir } from "./fixture/tmpdir"

const withShell = async (shell: string | undefined, fn: () => void | Promise<void>) => {
  const prev = process.env.SHELL
  if (shell === undefined) delete process.env.SHELL
  else process.env.SHELL = shell
  Shell.acceptable.reset()
  Shell.preferred.reset()
  try {
    await fn()
  } finally {
    if (prev === undefined) delete process.env.SHELL
    else process.env.SHELL = prev
    Shell.acceptable.reset()
    Shell.preferred.reset()
  }
}

describe("shell", () => {
  test("mobile filters server variables after plugin overrides and keeps runtime settings", () => {
    const settings = {
      PATH: "/system/bin:/private/.runtime-bin",
      LD_LIBRARY_PATH: "/private/lib",
      HOME: "/private",
      TMPDIR: "/private/cache",
      TRAPGAINT_STATE_HOME: "/private",
      npm_config_script_shell: "/system/bin/sh",
      PLUGIN_SETTING: "configured",
    }
    const extra = {
      ...settings,
      TRAPGAINT_SERVER_USERNAME: "test-user",
      TRAPGAINT_SERVER_PASSWORD: "test-only",
      TRAPGAINT_READY_FILE: "/private/fixture.json",
    }
    const mobile = Shell.childEnv(extra, "mobile")
    const desktop = Shell.childEnv(extra, "desktop")
    for (const [key, value] of Object.entries(settings)) expect(mobile[key]).toBe(value)
    for (const key of ["TRAPGAINT_SERVER_USERNAME", "TRAPGAINT_SERVER_PASSWORD", "TRAPGAINT_READY_FILE"]) {
      expect(Object.hasOwn(mobile, key)).toBe(false)
      expect(Object.hasOwn(desktop, key)).toBe(true)
    }
  })

  test("normalizes shell names", () => {
    expect(Shell.name("/bin/bash")).toBe("bash")
    if (process.platform === "win32") {
      expect(Shell.name("C:/tools/NU.EXE")).toBe("nu")
      expect(Shell.name("C:/tools/PWSH.EXE")).toBe("pwsh")
    }
  })

  test("detects login shells", () => {
    expect(Shell.login("/bin/bash")).toBe(true)
    expect(Shell.login("C:/tools/pwsh.exe")).toBe(false)
  })

  test("detects posix shells", () => {
    expect(Shell.posix("/bin/bash")).toBe(true)
    expect(Shell.posix("/bin/fish")).toBe(false)
    expect(Shell.posix("C:/tools/pwsh.exe")).toBe(false)
  })

  test("falls back when configured shell cannot be resolved", async () => {
    await withShell(undefined, async () => {
      const preferred = Shell.preferred()
      const acceptable = Shell.acceptable()
      expect(Shell.preferred("trapgaint-missing-shell")).toBe(preferred)
      expect(Shell.acceptable("trapgaint-missing-shell")).toBe(acceptable)
    })
  })

  test("falls back for terminal-only acceptable shells", () => {
    expect(Shell.name(Shell.acceptable("fish"))).not.toBe("fish")
    expect(Shell.name(Shell.acceptable("nu"))).not.toBe("nu")
  })

  test("Android selects system sh when the configured desktop shell is unavailable", () => {
    expect(Shell.androidShell()).toBe("/system/bin/sh")
    expect(Shell.androidShell("trapgaint-missing-shell")).toBe("/system/bin/sh")
    expect(Shell.androidShell("fish")).toBe("/system/bin/sh")
    expect(Shell.androidShell("nu")).toBe("/system/bin/sh")
    expect(Shell.args("/system/bin/sh", "node -v", "/project")).toEqual(["-c", "node -v"])
  })

  test.skipIf(process.platform === "win32")("checks shell executability before launching a command", async () => {
    await using tmp = await tmpdir()
    const file = path.join(tmp.path, "bash")
    await Bun.write(file, "not executable", { mode: 0o600 })
    for (const candidate of [file, path.join(file, "sh")]) {
      expect(Shell.acceptable(candidate)).not.toBe(candidate)
      expect(Shell.preferred(candidate)).not.toBe(candidate)
      expect(Shell.androidShell(candidate)).toBe("/system/bin/sh")
    }
    const executable = process.platform === "android" ? "/system/bin/sh" : "/bin/sh"
    expect(Shell.androidShell(executable)).toBe(executable)
  })

  test("builds command args per shell family", () => {
    expect(Shell.args("/bin/sh", "echo hi", "/tmp")).toEqual(["-c", "echo hi"])
    expect(Shell.args("/usr/bin/fish", "echo hi", "/tmp")).toEqual(["-c", "echo hi"])
    const zsh = Shell.args("/bin/zsh", "echo hi", "/tmp")
    expect(zsh[0]).toBe("-l")
    expect(zsh[1]).toBe("-c")
    expect(zsh.at(-1)).toBe("/tmp")
  })

  if (process.platform === "win32") {
    test("rejects blacklisted shells case-insensitively", async () => {
      await withShell("NU.EXE", async () => {
        expect(Shell.name(Shell.acceptable())).not.toBe("nu")
      })
    })

    test("normalizes Git Bash shell paths from env", async () => {
      const shell = "/cygdrive/c/Program Files/Git/bin/bash.exe"
      await withShell(shell, async () => {
        expect(Shell.preferred()).toBe(FSUtil.windowsPath(shell))
      })
    })

    test("resolves /usr/bin/bash from env to Git Bash", async () => {
      const bash = Shell.gitbash()
      if (!bash) return
      await withShell("/usr/bin/bash", async () => {
        expect(Shell.acceptable()).toBe(bash)
        expect(Shell.preferred()).toBe(bash)
      })
    })

    test("resolves bare bash to Git Bash before PATH", async () => {
      const bash = Shell.gitbash()
      if (!bash) return
      expect(Shell.acceptable("bash")).toBe(bash)
      expect(Shell.preferred("bash")).toBe(bash)
      await withShell("bash", async () => {
        expect(Shell.acceptable()).toBe(bash)
        expect(Shell.preferred()).toBe(bash)
      })
    })

    test("resolves bare PowerShell shells", async () => {
      const shell = which("pwsh") || which("powershell")
      if (!shell) return
      await withShell(path.win32.basename(shell), async () => {
        expect(Shell.preferred()).toBe(shell)
      })
    })
  }
})
