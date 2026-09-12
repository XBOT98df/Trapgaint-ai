;(function () {
  var key = "trapgaint-theme-id"
  var themeId = localStorage.getItem(key) || "oc-2"

  if (themeId === "oc-1") {
    themeId = "oc-2"
    localStorage.setItem(key, themeId)
    localStorage.removeItem("trapgaint-theme-css-light")
    localStorage.removeItem("trapgaint-theme-css-dark")
  }

  localStorage.setItem("trapgaint-color-scheme", "dark")
  var isDark = true
  var mode = "dark"

  document.documentElement.dataset.theme = themeId
  document.documentElement.dataset.colorScheme = "dark"
  document.documentElement.style.backgroundColor = "#080808"

  // Update theme-color meta tag to match app color scheme
  var metas = document.querySelectorAll("meta[name='theme-color']")
  if (metas.length > 0) metas[0].setAttribute("content", "#080808")

  if (themeId === "oc-2") return

  var css = localStorage.getItem("trapgaint-theme-css-dark")
  if (css) {
    var style = document.createElement("style")
    style.id = "oc-theme-preload"
    style.textContent =
      ":root{color-scheme:dark;--text-mix-blend-mode:plus-lighter;" +
      css +
      "}"
    document.head.appendChild(style)
  }
})()
