;(function () {
  function read(key) {
    try {
      return localStorage.getItem(key)
    } catch (_) {
      return null
    }
  }

  var key = "trapgaint-theme-id"
  var themeId = read(key) || "oc-2"

  if (themeId === "oc-1") {
    themeId = "oc-2"
    try {
      localStorage.setItem(key, themeId)
      localStorage.removeItem("trapgaint-theme-css-light")
      localStorage.removeItem("trapgaint-theme-css-dark")
    } catch (_) {}
  }

  var scheme = read("trapgaint-color-scheme")
  var isDark =
    scheme === "dark" ||
    (scheme !== "light" && (!window.matchMedia || window.matchMedia("(prefers-color-scheme: dark)").matches))
  var mode = isDark ? "dark" : "light"
  var background = isDark ? "#080808" : "#ffffff"

  document.documentElement.dataset.theme = themeId
  document.documentElement.dataset.colorScheme = mode
  document.documentElement.classList.toggle("dark", isDark)
  document.documentElement.style.colorScheme = mode
  document.documentElement.style.backgroundColor = background

  // Update theme-color meta tag to match app color scheme
  var metas = document.querySelectorAll("meta[name='theme-color']")
  if (metas.length > 0) metas[0].setAttribute("content", background)

  if (themeId === "oc-2") return

  var css = read(isDark ? "trapgaint-theme-css-dark" : "trapgaint-theme-css-light")
  if (css) {
    var style = document.createElement("style")
    style.id = "oc-theme-preload"
    style.textContent =
      ":root{color-scheme:" + mode + ";--text-mix-blend-mode:" + (isDark ? "plus-lighter" : "normal") + ";" + css + "}"
    document.head.appendChild(style)
  }
})()
