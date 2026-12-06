(() => {
  const root = document.documentElement
  const currentScript = document.currentScript
  const acrylicUrl = currentScript?.dataset?.acrylicUrl
    || (currentScript?.src ? new URL("../background/acrylic-settings.css", currentScript.src).href : null)
  if (!acrylicUrl) return
  const settingsUrl = new URL(acrylicUrl)
  const styleId = "orca-acrylic-settings"
  const acrylicBackground = /orca-plugin-image:\/\/installed\/local\.orca-acrylic-background\/([a-f0-9]{64}|[a-f0-9]{32}|dev)\//
  let revision = null
  let generation = 0
  let latestToken = ""
  let subscribed = false

  function loadStylesheet(next) {
    const token = next + "-" + (++generation)
    latestToken = token
    const stylesheet = document.createElement("link")
    stylesheet.rel = "stylesheet"
    settingsUrl.searchParams.set("revision", token)
    stylesheet.href = settingsUrl.href
    stylesheet.addEventListener("load", () => {
      if (revision !== next || token !== latestToken) {
        stylesheet.remove()
        return
      }
      const previous = document.getElementById(styleId)
      if (previous && previous !== stylesheet) previous.remove()
      stylesheet.id = styleId
    }, { once: true })
    stylesheet.addEventListener("error", () => stylesheet.remove(), { once: true })
    document.head.append(stylesheet)
  }

  function update(force = false) {
    const background = root.style.getPropertyValue("--orca-theme-background-image")
    const match = root.hasAttribute("data-theme-background")
      ? background.match(acrylicBackground)?.[1] ?? null
      : null
    root.toggleAttribute("data-orca-acrylic", Boolean(match))
    if (!match) {
      revision = null
      latestToken = ""
      document.getElementById(styleId)?.remove()
      return
    }
    if (!force && match === revision && document.getElementById(styleId)) return
    revision = match
    loadStylesheet(match)
  }

  function subscribe() {
    if (subscribed || typeof window.api?.plugins?.onChanged !== "function") return
    subscribed = true
    window.api.plugins.onChanged(() => update(true))
  }

  new MutationObserver(() => update(false)).observe(root, {
    attributes: true,
    attributeFilter: ["style", "data-theme-background"],
  })
  subscribe()
  if (!subscribed) window.addEventListener("DOMContentLoaded", subscribe, { once: true })
  update(false)
})()
