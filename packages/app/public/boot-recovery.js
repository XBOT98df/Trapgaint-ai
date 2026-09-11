;(function () {
  // Boot watchdog.
  //
  // The renderer is one ES module graph. If any module throws while it is being *evaluated*
  // — a module-scope side effect that needs a context provider, a storage read that is denied,
  // a stale module re-executed by an HMR update — then render() never runs, #root keeps zero
  // children, and the window is a black rectangle with no error anywhere on screen. Nothing
  // inside the graph can report that, because the graph is what failed. An in-tree
  // <ErrorBoundary> cannot either: it never mounted.
  //
  // This script is loaded as a classic script before the graph, so it is still alive when that
  // happens. It listens for the failure and turns "black window, no explanation, for minutes"
  // into something visible with a way out.
  var MOUNT_TIMEOUT = 12000
  var ERROR_GRACE = 1200
  var MAX_ERRORS = 5
  var errors = []
  var armed = true
  var shown = false

  function rootEl() {
    return document.getElementById("root")
  }

  function isEmpty() {
    var el = rootEl()
    return !el || el.childElementCount === 0
  }

  function describe(value) {
    if (!value) return ""
    if (typeof value === "string") return value
    if (value.stack) return String(value.stack)
    if (value.message) return String(value.message)
    try {
      return JSON.stringify(value)
    } catch {
      return String(value)
    }
  }

  function record(value) {
    var text = describe(value)
    if (!text || errors.indexOf(text) !== -1) return
    if (errors.length < MAX_ERRORS) errors.push(text)
    // Deliberately not gated on `armed`: the same failure happens on an HMR re-execution long
    // after a successful boot, and an empty #root is the signal either way.
    setTimeout(function () {
      if (isEmpty()) show()
    }, ERROR_GRACE)
  }

  function cssVar(name, fallback) {
    try {
      var value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
      return value || fallback
    } catch {
      return fallback
    }
  }

  function button(label, primary) {
    var el = document.createElement("button")
    el.type = "button"
    el.textContent = label
    el.style.cssText =
      "appearance:none;border-radius:6px;padding:7px 14px;font:inherit;font-size:13px;cursor:pointer;" +
      (primary
        ? "background:#ededed;color:#111111;border:1px solid #ededed;"
        : "background:transparent;color:inherit;border:1px solid rgba(255,255,255,0.22);")
    return el
  }

  function mount(node) {
    ;(document.body || document.documentElement).appendChild(node)
  }

  function show() {
    if (shown) return
    shown = true
    armed = false
    var detail = errors.join("\n\n") || "The interface did not finish starting."

    var overlay = document.createElement("div")
    overlay.id = "oc-boot-recovery"
    overlay.setAttribute("role", "alert")
    overlay.style.cssText =
      "position:fixed;inset:0;z-index:2147483647;display:flex;flex-direction:column;" +
      "align-items:center;justify-content:center;gap:14px;padding:32px;text-align:center;" +
      "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;" +
      "background:" +
      cssVar("--background-base", "#111111") +
      ";color:" +
      cssVar("--text-base", "#ededed") +
      ";"

    var title = document.createElement("div")
    title.textContent = "TrapGaint didn’t finish starting"
    title.style.cssText = "font-size:15px;font-weight:600;"

    var hint = document.createElement("div")
    hint.textContent = "Reloading the window usually fixes it. Your sessions are stored on disk and are not affected."
    hint.style.cssText = "font-size:13px;opacity:0.6;max-width:46ch;line-height:1.5;"

    var pre = document.createElement("pre")
    pre.textContent = detail
    pre.style.cssText =
      "margin:0;max-width:min(760px,90vw);max-height:34vh;overflow:auto;text-align:left;" +
      "white-space:pre-wrap;word-break:break-word;font-size:11px;line-height:1.5;opacity:0.75;" +
      "background:rgba(0,0,0,0.35);border:1px solid rgba(255,255,255,0.1);border-radius:8px;" +
      "padding:12px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;"

    var row = document.createElement("div")
    row.style.cssText = "display:flex;gap:8px;"
    var reload = button("Reload window", true)
    reload.addEventListener("click", function () {
      location.reload()
    })
    var copy = button("Copy details", false)
    copy.addEventListener("click", function () {
      try {
        navigator.clipboard.writeText(detail).then(
          function () {
            copy.textContent = "Copied"
          },
          function () {
            /* denied — the text above is selectable */
          },
        )
      } catch {
        /* no clipboard API in this renderer */
      }
    })
    row.appendChild(reload)
    row.appendChild(copy)

    overlay.appendChild(title)
    overlay.appendChild(hint)
    overlay.appendChild(pre)
    overlay.appendChild(row)
    mount(overlay)
  }

  // Something rendered, but the app never signalled that it came up. Don't replace a tree that
  // may still be hydrating — offer a way out next to it instead.
  function showSlowBanner() {
    if (shown || document.getElementById("oc-boot-slow")) return
    armed = false
    var bar = document.createElement("div")
    bar.id = "oc-boot-slow"
    bar.style.cssText =
      "position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:2147483646;" +
      "display:flex;align-items:center;gap:8px;padding:8px 10px 8px 14px;border-radius:9px;" +
      "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:12px;" +
      "background:#1c1c1c;color:#ededed;border:1px solid rgba(255,255,255,0.14);" +
      "box-shadow:0 8px 24px rgba(0,0,0,0.45);"

    var label = document.createElement("span")
    label.textContent = "Still starting up…"
    label.style.cssText = "margin-right:2px;"

    var reload = button("Reload", false)
    reload.style.padding = "4px 10px"
    reload.addEventListener("click", function () {
      location.reload()
    })
    var dismiss = button("Dismiss", false)
    dismiss.style.padding = "4px 10px"
    dismiss.addEventListener("click", function () {
      bar.remove()
    })

    bar.appendChild(label)
    bar.appendChild(reload)
    bar.appendChild(dismiss)
    mount(bar)
  }

  window.addEventListener("error", function (event) {
    record(event.error || event.message)
  })
  window.addEventListener("unhandledrejection", function (event) {
    record(event.reason)
  })

  // The renderer calls ok() once the app tree is actually mounted under its providers.
  window.__ocBoot = {
    ok: function () {
      armed = false
      var banner = document.getElementById("oc-boot-slow")
      if (banner) banner.remove()
      var overlay = document.getElementById("oc-boot-recovery")
      if (overlay) {
        overlay.remove()
        shown = false
      }
      errors.length = 0
    },
    fail: record,
  }

  setTimeout(function () {
    if (!armed) return
    if (isEmpty() || errors.length) show()
    else showSlowBanner()
  }, MOUNT_TIMEOUT)
})()
