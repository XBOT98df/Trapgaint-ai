;(function () {
  var key = "trapgaint-theme-id"
  var themeId = localStorage.getItem(key) || "oc-2"

  if (themeId === "oc-1") {
    themeId = "oc-2"
    localStorage.setItem(key, themeId)
    localStorage.removeItem("trapgaint-theme-css-light")
    localStorage.removeItem("trapgaint-theme-css-dark")
  }

  var desktop = document.documentElement.dataset.platform === "desktop"
  var mobile = document.documentElement.hasAttribute("data-native-mobile")
  var saved = localStorage.getItem("trapgaint-color-scheme")
  var scheme = mobile ? "system" : "dark"
  if ((desktop || mobile) && (saved === "dark" || saved === "light" || saved === "system")) scheme = saved
  var isDark = scheme === "dark" || (scheme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches)
  var mode = isDark ? "dark" : "light"
  var background =
    document.documentElement.style.getPropertyValue("--shell-bg-" + mode).trim() || (isDark ? "#080808" : "#fafafa")
  localStorage.setItem("trapgaint-color-scheme", scheme)

  document.documentElement.dataset.theme = themeId
  document.documentElement.dataset.colorScheme = mode
  document.documentElement.style.backgroundColor = background
  if (desktop || mobile) {
    document.documentElement.classList.toggle("dark", isDark)
    document.documentElement.style.colorScheme = mode
  }

  var metas = document.querySelectorAll("meta[name='theme-color']")
  if (metas.length > 0) metas[0].setAttribute("content", background)

  if (themeId === "oc-2") return

  var css = localStorage.getItem("trapgaint-theme-css-" + mode)
  if (css) {
    var style = document.createElement("style")
    style.id = "oc-theme-preload"
    style.textContent =
      ":root{color-scheme:" +
      mode +
      ";--text-mix-blend-mode:" +
      (isDark ? "plus-lighter" : "multiply") +
      ";" +
      css +
      "}"
    document.head.appendChild(style)
  }
})()
