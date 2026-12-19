import { execFile } from "node:child_process"
import { randomUUID } from "node:crypto"
import { copyFile, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { promisify } from "node:util"
import { backgroundDirectory, orcaCLI } from "./library.mjs"

const execute = promisify(execFile)
const themes = ["themes/light.json", "themes/dark.json"]

export const acrylicDefaults = {
  globalTint: "",
  left: { opacity: 65, blur: 18, tone: 0, tint: "" },
  right: { opacity: 70, blur: 18, tone: 0, tint: "" },
  chat: { opacity: 55, blur: 14, tone: 0, tint: "" },
  composer: { opacity: 55, blur: 18, tone: 0, tint: "" },
  bubble: { enabled: true, opacity: 25, blur: 0, tone: 0, tint: "" },
}

export const readabilityDefaults = {
  contrast: 0,
  halo: 0,
  stroke: 0,
  iconHalo: false,
  fontWeight: 0,
  fontFamily: "",
  fontSizeDelta: 0,
  letterSpacing: 0,
  inlineCodeStyle: "colorful",
  inlineCodeColor: "#6D28D9",
}

const allowedFontWeights = new Set([0, 400, 450, 500, 550, 600])
const genericFontFamilies = new Set(["sans-serif", "serif", "monospace", "system-ui", "ui-sans-serif", "ui-serif", "ui-monospace"])
const inlineCodePresets = {
  rose: { light: "#BE185D", dark: "#F472B6" },
  violet: { light: "#6D28D9", dark: "#C084FC" },
  blue: { light: "#1D4ED8", dark: "#60A5FA" },
  teal: { light: "#0F766E", dark: "#2DD4BF" },
  amber: { light: "#B45309", dark: "#FBBF24" },
}
const allowedInlineCodeStyles = new Set(["colorful", "rose", "violet", "blue", "teal", "amber", "custom", "native"])

export function sanitizeHexColor(value, fallback = "") {
  if (typeof value !== "string") return fallback
  const trimmed = value.trim()
  if (!trimmed || trimmed.toLowerCase() === "auto") return ""
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(trimmed)
  if (!match) return fallback
  let hex = match[1]
  if (hex.length === 3) hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2]
  return "#" + hex.toUpperCase()
}

export function normalizeAcrylic(input, fallback = acrylicDefaults) {
  function clamp(value, minimum, maximum, preset) {
    return Number.isFinite(value) ? Math.round(Math.max(minimum, Math.min(maximum, value))) : preset
  }
  function surface(name) {
    const defaults = acrylicDefaults[name]
    const preset = { ...defaults, ...(fallback?.[name] || {}) }
    const source = input?.[name]
    const hasTint = Boolean(source && Object.prototype.hasOwnProperty.call(source, "tint"))
    const base = {
      opacity: clamp(source?.opacity, 0, 100, preset.opacity),
      blur: clamp(source?.blur, 0, 40, preset.blur),
      tone: clamp(source?.tone, -100, 100, preset.tone),
      tint: hasTint ? sanitizeHexColor(source.tint, "") : sanitizeHexColor(preset.tint, ""),
    }
    if (name === "bubble") {
      base.enabled = typeof source?.enabled === "boolean" ? source.enabled : preset.enabled !== false
    }
    return base
  }
  const hasGlobalTint = Boolean(input && Object.prototype.hasOwnProperty.call(input, "globalTint"))
  return {
    globalTint: hasGlobalTint
      ? sanitizeHexColor(input.globalTint, "")
      : sanitizeHexColor(fallback?.globalTint, acrylicDefaults.globalTint),
    left: surface("left"),
    right: surface("right"),
    chat: surface("chat"),
    composer: surface("composer"),
    bubble: surface("bubble"),
  }
}

function sanitizeFontFamily(value, fallback = "") {
  if (typeof value !== "string") return fallback
  const cleaned = value
    .replace(/[\r\n\t;{}<>\\"'`]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120)
  return cleaned
}

export function normalizeReadability(input, fallback = readabilityDefaults) {
  const preset = { ...readabilityDefaults, ...(fallback || {}) }
  const clampInt = (value, min, max, def) => (
    Number.isFinite(value) ? Math.round(Math.max(min, Math.min(max, value))) : def
  )
  const clampStep = (value, min, max, step, def) => {
    if (!Number.isFinite(value)) return def
    const clamped = Math.max(min, Math.min(max, value))
    return Number((Math.round(clamped / step) * step).toFixed(4))
  }
  const rawWeight = Number.isFinite(input?.fontWeight) ? Math.round(input.fontWeight) : preset.fontWeight
  const fontWeight = allowedFontWeights.has(rawWeight) ? rawWeight : preset.fontWeight
  const fontFamily = input && Object.prototype.hasOwnProperty.call(input, "fontFamily")
    ? sanitizeFontFamily(input.fontFamily, "")
    : sanitizeFontFamily(preset.fontFamily, "")
  const rawCodeStyle = typeof input?.inlineCodeStyle === "string" ? input.inlineCodeStyle.trim() : ""
  const fallbackCodeStyle = allowedInlineCodeStyles.has(preset.inlineCodeStyle)
    ? preset.inlineCodeStyle
    : readabilityDefaults.inlineCodeStyle
  const inlineCodeStyle = allowedInlineCodeStyles.has(rawCodeStyle) ? rawCodeStyle : fallbackCodeStyle
  const inlineCodeColor = sanitizeHexColor(
    input?.inlineCodeColor,
    sanitizeHexColor(preset.inlineCodeColor, readabilityDefaults.inlineCodeColor)
  ) || readabilityDefaults.inlineCodeColor

  return {
    contrast: clampInt(input?.contrast, 0, 100, preset.contrast),
    halo: clampInt(input?.halo, 0, 100, preset.halo),
    stroke: clampStep(input?.stroke, 0, 2, 0.25, preset.stroke),
    iconHalo: typeof input?.iconHalo === "boolean" ? input.iconHalo : preset.iconHalo === true,
    fontWeight,
    fontFamily,
    fontSizeDelta: clampStep(input?.fontSizeDelta, -1, 3, 0.5, preset.fontSizeDelta),
    letterSpacing: clampStep(input?.letterSpacing, 0, 0.06, 0.005, preset.letterSpacing),
    inlineCodeStyle,
    inlineCodeColor,
  }
}

function backdropValue(blur, saturate = 1.18) {
  return blur > 0 ? "blur(" + blur + "px) saturate(" + saturate + ")" : "none"
}

function escapeCssUrl(url) {
  return String(url).replaceAll("\\", "\\\\").replaceAll('"', '\\"')
}

function mixHex(fromHex, toHex, ratio) {
  const t = Math.max(0, Math.min(1, ratio))
  const parse = (hex) => [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ]
  const a = parse(fromHex)
  const b = parse(toHex)
  const channel = (i) => Math.round(a[i] + (b[i] - a[i]) * t).toString(16).padStart(2, "0")
  return "#" + channel(0) + channel(1) + channel(2)
}

function formatFontStack(fontFamily) {
  const parts = fontFamily
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => (genericFontFamilies.has(part.toLowerCase()) ? part.toLowerCase() : '"' + part + '"'))
  if (!parts.length) return ""
  return parts.join(", ") + ', "Segoe UI", "Microsoft YaHei UI", system-ui, sans-serif'
}

function readabilityStyles(input) {
  const r = normalizeReadability(input)
  const rules = []
  const acrylicRoot = ":root[data-theme-background][data-orca-acrylic]"
  const lightRoot = ":root:not(.dark)[data-theme-background][data-orca-acrylic]"
  const darkRoot = ":root.dark[data-theme-background][data-orca-acrylic]"
  const nonChatRegions = ":is([data-sidebar-content-shell], [data-app-rail-nav], nav.group\\/rail.bg-worktree-sidebar, .titlebar-left:not(.titlebar-left-floating), [data-tab-group-strip-id], .titlebar, .titlebar-left-floating, [data-right-sidebar-panel-card], [data-right-sidebar-panel], .side-activity-bar-windows-inset)"
  const allRegions = ":is([data-native-chat-root], [data-sidebar-content-shell], [data-app-rail-nav], nav.group\\/rail.bg-worktree-sidebar, .titlebar-left:not(.titlebar-left-floating), [data-tab-group-strip-id], .titlebar, .titlebar-left-floating, [data-right-sidebar-panel-card], [data-right-sidebar-panel], .side-activity-bar-windows-inset)"
  const lightChat = acrylicRoot + ' [data-native-chat-root][data-native-chat-scheme="light"], ' + lightRoot + ' [data-native-chat-root]:not([data-native-chat-scheme="dark"])'
  const darkChat = acrylicRoot + ' [data-native-chat-root][data-native-chat-scheme="dark"], ' + darkRoot + ' [data-native-chat-root]:not([data-native-chat-scheme="light"])'
  const inverseExcluded = ":is(.bg-primary, .bg-primary *, .text-primary-foreground, .text-primary-foreground *, .bg-destructive, .bg-destructive *, .text-destructive-foreground, .text-destructive-foreground *, .bg-foreground, .bg-foreground *, .text-background, .text-background *, .xterm, .xterm *, .monaco-editor, .monaco-editor *, .cm-editor, .cm-editor *)"

  if (r.contrast > 0) {
    const t = r.contrast / 100
    const lightFg = mixHex("#171717", "#000000", t)
    const lightMuted = mixHex("#696969", "#1f1f1f", t)
    const lightHint = mixHex("#8c8c8c", "#2e2e2e", t)
    const darkFg = mixHex("#ecedef", "#ffffff", t)
    const darkMuted = mixHex("#acacac", "#e4e4e7", t)
    const darkHint = mixHex("#8a8a8e", "#d4d4d8", t)
    const fgMix = Math.round(88 + 12 * t)
    const strongMix = Math.round(98 + 2 * t)
    const lightHintMix = Math.round(72 + 26 * t)
    const darkFaintMix = Math.round(83 + 17 * t)
    const darkHintMix = Math.round(67 + 29 * t)
    const senderMix = Math.round(82 + 18 * t)
    const codeMix = Math.round(85 + 15 * t)

    rules.push(
      lightRoot + " {",
      "  --foreground: " + lightFg + " !important;",
      "  --sidebar-foreground: " + lightFg + " !important;",
      "  --card-foreground: " + lightFg + " !important;",
      "  --popover-foreground: " + lightFg + " !important;",
      "  --muted-foreground: " + lightMuted + " !important;",
      "  --chat-foreground-mix: " + fgMix + "% !important;",
      "  --chat-strong-mix: " + strongMix + "% !important;",
      "  --chat-faint-mix: 100% !important;",
      "  --chat-hint-mix: " + lightHintMix + "% !important;",
      "}",
      lightChat + " {",
      "  --foreground: " + lightFg + " !important;",
      "  --card-foreground: " + lightFg + " !important;",
      "  --popover-foreground: " + lightFg + " !important;",
      "  --muted-foreground: " + lightMuted + " !important;",
      "  --chat-source-muted-foreground: " + lightMuted + " !important;",
      "  --chat-foreground-mix: " + fgMix + "% !important;",
      "  --chat-strong-mix: " + strongMix + "% !important;",
      "  --chat-faint-mix: 100% !important;",
      "  --chat-hint-mix: " + lightHintMix + "% !important;",
      "  --chat-foreground: color-mix(in srgb, " + lightFg + " " + fgMix + "%, var(--chat-canvas)) !important;",
      "  --chat-foreground-strong: color-mix(in srgb, " + lightFg + " " + strongMix + "%, var(--chat-canvas)) !important;",
      "  --chat-foreground-faint: " + lightMuted + " !important;",
      "  --chat-hint: " + lightHint + " !important;",
      "  --chat-sender: color-mix(in srgb, " + lightFg + " " + senderMix + "%, var(--chat-canvas)) !important;",
      "  --chat-code-foreground: color-mix(in srgb, " + lightFg + " " + codeMix + "%, var(--chat-canvas)) !important;",
      "}",
      darkRoot + " {",
      "  --foreground: " + darkFg + " !important;",
      "  --sidebar-foreground: " + darkFg + " !important;",
      "  --card-foreground: " + darkFg + " !important;",
      "  --popover-foreground: " + darkFg + " !important;",
      "  --muted-foreground: " + darkMuted + " !important;",
      "  --chat-foreground-mix: " + fgMix + "% !important;",
      "  --chat-strong-mix: " + strongMix + "% !important;",
      "  --chat-faint-mix: " + darkFaintMix + "% !important;",
      "  --chat-hint-mix: " + darkHintMix + "% !important;",
      "}",
      darkChat + " {",
      "  --foreground: " + darkFg + " !important;",
      "  --card-foreground: " + darkFg + " !important;",
      "  --popover-foreground: " + darkFg + " !important;",
      "  --muted-foreground: " + darkMuted + " !important;",
      "  --chat-source-muted-foreground: " + darkMuted + " !important;",
      "  --chat-foreground-mix: " + fgMix + "% !important;",
      "  --chat-strong-mix: " + strongMix + "% !important;",
      "  --chat-faint-mix: " + darkFaintMix + "% !important;",
      "  --chat-hint-mix: " + darkHintMix + "% !important;",
      "  --chat-foreground: color-mix(in srgb, " + darkFg + " " + fgMix + "%, var(--chat-canvas)) !important;",
      "  --chat-foreground-strong: color-mix(in srgb, " + darkFg + " " + strongMix + "%, var(--chat-canvas)) !important;",
      "  --chat-foreground-faint: " + darkMuted + " !important;",
      "  --chat-hint: " + darkHint + " !important;",
      "  --chat-sender: color-mix(in srgb, " + darkFg + " " + senderMix + "%, var(--chat-canvas)) !important;",
      "  --chat-code-foreground: color-mix(in srgb, " + darkFg + " " + codeMix + "%, var(--chat-canvas)) !important;",
      "}",
      acrylicRoot + " [data-native-chat-root] :is(textarea, input)::placeholder {",
      "  color: var(--chat-hint) !important;",
      "  opacity: 1 !important;",
      "}",
      acrylicRoot + " " + nonChatRegions + " :is(textarea, input)::placeholder {",
      "  color: var(--muted-foreground) !important;",
      "  opacity: 0.92 !important;",
      "}"
    )
  }

  if (r.halo > 0 || r.stroke > 0) {
    const lightProps = []
    const darkProps = []
    if (r.halo > 0) {
      const s = r.halo / 100
      const r1 = (1.2 + 1.0 * s).toFixed(1)
      const r2 = (2.6 + 2.4 * s).toFixed(1)
      const r3 = (5.5 + 5.5 * s).toFixed(1)
      const la1 = (0.45 + 0.53 * s).toFixed(2)
      const la2 = (0.28 + 0.60 * s).toFixed(2)
      const la3 = (0.14 + 0.56 * s).toFixed(2)
      const da1 = (0.50 + 0.48 * s).toFixed(2)
      const da2 = (0.32 + 0.56 * s).toFixed(2)
      const da3 = (0.18 + 0.54 * s).toFixed(2)
      lightProps.push(
        "  text-shadow: 0 0 " + r1 + "px rgba(255, 255, 255, " + la1 + "), 0 0 " + r2 + "px rgba(255, 255, 255, " + la2 + "), 0 0 " + r3 + "px rgba(255, 255, 255, " + la3 + ");"
      )
      darkProps.push(
        "  text-shadow: 0 0 " + r1 + "px rgba(0, 0, 0, " + da1 + "), 0 0 " + r2 + "px rgba(0, 0, 0, " + da2 + "), 0 0 " + r3 + "px rgba(0, 0, 0, " + da3 + ");"
      )
    }
    if (r.stroke > 0) {
      lightProps.push(
        "  paint-order: stroke fill;",
        "  -webkit-text-stroke: " + r.stroke + "px rgba(255, 255, 255, 0.92);"
      )
      darkProps.push(
        "  paint-order: stroke fill;",
        "  -webkit-text-stroke: " + r.stroke + "px rgba(0, 0, 0, 0.90);"
      )
    }
    rules.push(
      lightChat + ",",
      lightRoot + " " + nonChatRegions + " {",
      ...lightProps,
      "}",
      darkChat + ",",
      darkRoot + " " + nonChatRegions + " {",
      ...darkProps,
      "}",
      acrylicRoot + " " + allRegions + " " + inverseExcluded + " {",
      "  text-shadow: none !important;",
      "  -webkit-text-stroke: 0 transparent !important;",
      "}",
      acrylicRoot + " " + allRegions + " ::selection {",
      "  text-shadow: none;",
      "  -webkit-text-stroke: 0 transparent;",
      "}"
    )
  }

  if (r.iconHalo) {
    const s = r.halo > 0 ? r.halo / 100 : 0.7
    const radius = (1.5 + 1.5 * s).toFixed(1)
    const lightAlpha = (0.55 + 0.40 * s).toFixed(2)
    const darkAlpha = (0.55 + 0.37 * s).toFixed(2)
    rules.push(
      acrylicRoot + ' [data-native-chat-root][data-native-chat-scheme="light"] svg,',
      lightRoot + ' [data-native-chat-root]:not([data-native-chat-scheme="dark"]) svg,',
      lightRoot + " " + nonChatRegions + " svg {",
      "  filter: drop-shadow(0 0 " + radius + "px rgba(255, 255, 255, " + lightAlpha + "));",
      "}",
      acrylicRoot + ' [data-native-chat-root][data-native-chat-scheme="dark"] svg,',
      darkRoot + ' [data-native-chat-root]:not([data-native-chat-scheme="light"]) svg,',
      darkRoot + " " + nonChatRegions + " svg {",
      "  filter: drop-shadow(0 0 " + radius + "px rgba(0, 0, 0, " + darkAlpha + "));",
      "}",
      acrylicRoot + " " + allRegions + " " + inverseExcluded + " svg,",
      acrylicRoot + " " + allRegions + " :is(.bg-primary, .bg-destructive, .bg-foreground) svg {",
      "  filter: none !important;",
      "}"
    )
  }

  if (r.fontWeight > 0) {
    const w = r.fontWeight
    const mediumWeight = Math.min(700, Math.max(500, w + 75))
    const semiWeight = Math.min(800, Math.max(600, w + 150))
    const boldWeight = Math.min(900, Math.max(700, w + 200))
    rules.push(
      acrylicRoot + " " + allRegions + ",",
      acrylicRoot + " " + allRegions + ' :is(p, li, td, th, dd, dt, blockquote, textarea, input, [contenteditable="true"], .font-normal, .native-chat-markdown) {',
      "  font-weight: " + w + ";",
      "}",
      acrylicRoot + " " + allRegions + " .font-medium {",
      "  font-weight: " + mediumWeight + ";",
      "}",
      acrylicRoot + " " + allRegions + " :is(h1, h2, h3, h4, .font-semibold) {",
      "  font-weight: " + semiWeight + ";",
      "}",
      acrylicRoot + " " + allRegions + " :is(strong, b, .font-bold) {",
      "  font-weight: " + boldWeight + ";",
      "}"
    )
  }

  if (r.fontFamily) {
    const stack = formatFontStack(r.fontFamily)
    if (stack) {
      rules.push(
        acrylicRoot + " {",
        "  --app-font-family: " + stack + " !important;",
        "  --font-sans: " + stack + " !important;",
        "}",
        acrylicRoot + " :is([data-native-chat-root], .native-chat-appearance) {",
        "  --chat-font-family: " + stack + " !important;",
        "  font-family: " + stack + " !important;",
        "}",
        acrylicRoot + " " + nonChatRegions + " {",
        "  font-family: " + stack + ";",
        "}",
        acrylicRoot + " :is([data-native-chat-root], .native-chat-appearance) :is(code, pre, .font-mono) {",
        "  font-family: var(--chat-code-font-family, var(--font-mono)) !important;",
        "}"
      )
    }
  }

  if (r.fontSizeDelta !== 0) {
    const deltaExpr = r.fontSizeDelta > 0
      ? "+ " + r.fontSizeDelta + "px"
      : "- " + Math.abs(r.fontSizeDelta) + "px"
    rules.push(
      acrylicRoot + " :is([data-native-chat-root], .native-chat-appearance) {",
      "  --text-sm: calc(var(--chat-font-size, 0.875rem) " + deltaExpr + ") !important;",
      "  --chat-ui-size: calc(var(--chat-ui-font-size, var(--chat-font-size, 0.875rem)) " + deltaExpr + ") !important;",
      "  --text-xs: min(var(--text-sm), calc(var(--chat-ui-size) * 12 / 14)) !important;",
      "  --text-2xs: min(var(--text-sm), calc(var(--chat-ui-size) * 11 / 14)) !important;",
      "  --text-chat-code: calc(var(--chat-code-font-size, 0.75rem) " + deltaExpr + ") !important;",
      "}",
      acrylicRoot + " " + nonChatRegions + " {",
      "  --text-sm: calc(0.875rem " + deltaExpr + ") !important;",
      "  --text-xs: calc(0.75rem " + deltaExpr + ") !important;",
      "}"
    )
  }

  if (r.letterSpacing > 0) {
    rules.push(
      acrylicRoot + " " + allRegions + ",",
      acrylicRoot + " .native-chat-appearance {",
      "  letter-spacing: " + r.letterSpacing + "em !important;",
      "}",
      acrylicRoot + " " + allRegions + " :is(code, pre, .font-mono, .xterm, .xterm *) {",
      "  letter-spacing: 0 !important;",
      "}"
    )
  }

  if (r.inlineCodeStyle !== "native") {
    const lightInlineCode = acrylicRoot + ' [data-native-chat-root][data-native-chat-scheme="light"] .native-chat-markdown :not(pre) > code, '
      + lightRoot + ' [data-native-chat-root]:not([data-native-chat-scheme="dark"]) .native-chat-markdown :not(pre) > code'
    const darkInlineCode = acrylicRoot + ' [data-native-chat-root][data-native-chat-scheme="dark"] .native-chat-markdown :not(pre) > code, '
      + darkRoot + ' [data-native-chat-root]:not([data-native-chat-scheme="light"]) .native-chat-markdown :not(pre) > code'
    if (r.inlineCodeStyle === "colorful") {
      rules.push(
        lightInlineCode + " {",
        "  background-color: transparent !important;",
        "  background-image: linear-gradient(90deg, #b8186d 0%, #6d28d9 52%, #0369a1 100%) !important;",
        "  -webkit-background-clip: text !important;",
        "  background-clip: text !important;",
        "  color: transparent !important;",
        "  -webkit-text-fill-color: transparent !important;",
        "  -webkit-box-decoration-break: clone;",
        "  box-decoration-break: clone;",
        "  padding: 0 0.2em !important;",
        "  font-weight: 600;",
        "  text-shadow: none !important;",
        "  -webkit-text-stroke: 0 transparent !important;",
        "  filter: drop-shadow(0 0 1.5px rgba(255, 255, 255, 0.65));",
        "}",
        darkInlineCode + " {",
        "  background-color: transparent !important;",
        "  background-image: linear-gradient(90deg, #f472b6 0%, #c084fc 52%, #38bdf8 100%) !important;",
        "  -webkit-background-clip: text !important;",
        "  background-clip: text !important;",
        "  color: transparent !important;",
        "  -webkit-text-fill-color: transparent !important;",
        "  -webkit-box-decoration-break: clone;",
        "  box-decoration-break: clone;",
        "  padding: 0 0.2em !important;",
        "  font-weight: 600;",
        "  text-shadow: none !important;",
        "  -webkit-text-stroke: 0 transparent !important;",
        "  filter: drop-shadow(0 0 2px rgba(0, 0, 0, 0.75));",
        "}",
        acrylicRoot + " [data-native-chat-root] .native-chat-markdown :not(pre) > code::selection {",
        "  -webkit-text-fill-color: var(--chat-selection-foreground, var(--chat-foreground)) !important;",
        "  color: var(--chat-selection-foreground, var(--chat-foreground)) !important;",
        "}"
      )
    } else {
      const presetColors = inlineCodePresets[r.inlineCodeStyle]
      const lightColor = presetColors ? presetColors.light : r.inlineCodeColor
      const darkColor = presetColors ? presetColors.dark : r.inlineCodeColor
      rules.push(
        lightInlineCode + " {",
        "  background-color: transparent !important;",
        "  padding: 0 0.2em !important;",
        "  font-weight: 600;",
        "  color: " + lightColor + " !important;",
        "}",
        darkInlineCode + " {",
        "  background-color: transparent !important;",
        "  padding: 0 0.2em !important;",
        "  font-weight: 600;",
        "  color: " + darkColor + " !important;",
        "}"
      )
    }
  }

  return rules
}

function normalizeChatAction(action) {
  if (!action || typeof action !== "object") return null
  const seq = Number.isFinite(action.seq) ? Math.max(0, Math.trunc(action.seq)) : 0
  const mode = ["active", "clear-all", "remove-id"].includes(action.mode) ? action.mode : "none"
  if (!seq || mode === "none") return null
  const id = typeof action.id === "string" && /^local-[a-f0-9]{32}$/.test(action.id) ? action.id : ""
  const image = typeof action.image === "string" && action.image.startsWith("file://") ? action.image : ""
  const video = typeof action.video === "string" && action.video.startsWith("file://") ? action.video : ""
  const opacity = Number.isFinite(action.opacity)
    ? Number((Math.max(0, Math.min(100, action.opacity)) / 100).toFixed(2))
    : 1
  return { seq, mode, id, image, video, opacity }
}

function surfaceColorExpr(nativeColor, tone, tint, scheme) {
  const customTint = sanitizeHexColor(tint, "")
  const base = customTint || nativeColor
  const t = Number.isFinite(tone) ? Math.round(Math.max(-100, Math.min(100, tone))) : 0
  if (t === 0) return base
  if (customTint) {
    if (t < 0) {
      return "color-mix(in srgb, #000000 " + Math.abs(t) + "%, " + base + ")"
    }
    return "color-mix(in srgb, #ffffff " + Math.round(t * 0.75) + "%, " + base + ")"
  }
  if (scheme === "dark") {
    if (t < 0) {
      return "color-mix(in srgb, #000000 " + Math.abs(t) + "%, " + base + ")"
    }
    return "color-mix(in srgb, #ffffff " + Math.round(t * 0.55) + "%, " + base + ")"
  }
  if (t < 0) {
    return "color-mix(in srgb, #000000 " + Math.round(Math.abs(t) * 0.85) + "%, " + base + ")"
  }
  return "color-mix(in srgb, #ffffff " + t + "%, " + base + ")"
}

function surfaceToneStyles(acrylic) {
  const { globalTint, left, right, chat, composer, bubble } = acrylic
  const composerNative = "color-mix(in srgb, var(--chat-source-foreground) var(--chat-composer-mix, 0%), var(--chat-canvas))"
  const acrylicRoot = ":root[data-theme-background][data-orca-acrylic]"
  const lightRoot = ":root:not(.dark)[data-orca-acrylic]"
  const darkRoot = ":root.dark[data-orca-acrylic]"
  const lightChat = acrylicRoot + ' [data-native-chat-root][data-native-chat-scheme="light"], :root:not(.dark)[data-theme-background][data-orca-acrylic] [data-native-chat-root]:not([data-native-chat-scheme="dark"])'
  const darkChat = acrylicRoot + ' [data-native-chat-root][data-native-chat-scheme="dark"], :root.dark[data-theme-background][data-orca-acrylic] [data-native-chat-root]:not([data-native-chat-scheme="light"])'

  function resolved(scheme) {
    const bubbleBase = scheme === "dark" ? "#536B9A" : "#A5B9D4"
    const bubbleSurface = surfaceColorExpr(bubbleBase, bubble.tone, bubble.tint || globalTint, scheme)
    return {
      left: surfaceColorExpr("var(--worktree-sidebar)", left.tone, left.tint || globalTint, scheme),
      right: surfaceColorExpr("var(--sidebar)", right.tone, right.tint || globalTint, scheme),
      chat: surfaceColorExpr("var(--chat-canvas)", chat.tone, chat.tint || globalTint, scheme),
      composer: surfaceColorExpr(composerNative, composer.tone, composer.tint || globalTint, scheme),
      bubble: bubbleSurface,
      bubbleBg: "color-mix(in srgb, " + bubbleSurface + " " + bubble.opacity + "%, transparent)",
    }
  }

  const light = resolved("light")
  const dark = resolved("dark")
  return [
    lightRoot + " {",
    "  --oa-left-surface: " + light.left + ";",
    "  --oa-right-surface: " + light.right + ";",
    "  --oa-chat-surface: " + light.chat + ";",
    "  --oa-composer-surface: " + light.composer + ";",
    "  --oa-bubble-surface: " + light.bubble + ";",
    "  --oa-bubble-bg: " + light.bubbleBg + ";",
    "}",
    darkRoot + " {",
    "  --oa-left-surface: " + dark.left + ";",
    "  --oa-right-surface: " + dark.right + ";",
    "  --oa-chat-surface: " + dark.chat + ";",
    "  --oa-composer-surface: " + dark.composer + ";",
    "  --oa-bubble-surface: " + dark.bubble + ";",
    "  --oa-bubble-bg: " + dark.bubbleBg + ";",
    "}",
    lightChat + " {",
    "  --oa-chat-surface: " + light.chat + ";",
    "  --oa-composer-surface: " + light.composer + ";",
    "  --oa-bubble-surface: " + light.bubble + ";",
    "  --oa-bubble-bg: " + light.bubbleBg + ";",
    "}",
    darkChat + " {",
    "  --oa-chat-surface: " + dark.chat + ";",
    "  --oa-composer-surface: " + dark.composer + ";",
    "  --oa-bubble-surface: " + dark.bubble + ";",
    "  --oa-bubble-bg: " + dark.bubbleBg + ";",
    "}",
  ]
}

export async function hasThemeBackground(directory = backgroundDirectory) {
  try {
    const checks = await Promise.all(themes.map(async (name) => {
      const theme = JSON.parse(await readFile(join(directory, name), "utf8"))
      return typeof theme?.background?.path === "string" && theme.background.path.length > 0
    }))
    return checks.every(Boolean)
  } catch {
    return false
  }
}

export function acrylicStyles(appearance, randomChat = {}, readability = readabilityDefaults, chatAction = null) {
  const acrylic = normalizeAcrylic(appearance)
  const { left, right, chat, composer, bubble } = acrylic
  const pool = Array.isArray(randomChat?.pool)
    ? randomChat.pool.filter((url) => typeof url === "string" && url.startsWith("file://")).slice(0, 500)
    : []
  const randomEnabled = randomChat?.enabled === true && pool.length > 0
  const seed = Number.isFinite(randomChat?.seed) ? Math.trunc(randomChat.seed) : 0
  const randomOpacity = Number.isFinite(randomChat?.opacity)
    ? Number((Math.max(0, Math.min(100, randomChat.opacity)) / 100).toFixed(2))
    : 0.8
  const action = normalizeChatAction(chatAction)
  const lines = [
    ":root[data-orca-acrylic] {",
    "  --oa-left-opacity: " + left.opacity + "%;",
    "  --oa-left-blur: " + left.blur + "px;",
    "  --oa-left-backdrop: " + backdropValue(left.blur, 1.18) + ";",
    "  --oa-right-opacity: " + right.opacity + "%;",
    "  --oa-right-blur: " + right.blur + "px;",
    "  --oa-right-backdrop: " + backdropValue(right.blur, 1.18) + ";",
    "  --oa-chat-opacity: " + chat.opacity + "%;",
    "  --oa-chat-blur: " + chat.blur + "px;",
    "  --oa-chat-backdrop: " + backdropValue(chat.blur, 1.18) + ";",
    "  --oa-composer-opacity: " + composer.opacity + "%;",
    "  --oa-composer-blur: " + composer.blur + "px;",
    "  --oa-composer-backdrop: " + backdropValue(composer.blur, 1.2) + ";",
    "  --oa-bubble-opacity: " + bubble.opacity + "%;",
    "  --oa-bubble-blur: " + bubble.blur + "px;",
    "  --oa-bubble-backdrop: " + backdropValue(bubble.blur, 1.18) + ";",
  ]
  if (!bubble.enabled) {
    lines.push(
      "  --oa-assistant-radius: 0px;",
      "  --oa-assistant-border-width: 0px;",
      "  --oa-assistant-border: transparent;",
      "  --oa-assistant-padding-x: 0px;",
      "  --oa-assistant-padding-y: 0px;",
      "  --oa-assistant-padding-y-actions: 0px;",
      "  --oa-assistant-bg: transparent;",
      "  --oa-assistant-backdrop: none;"
    )
  }
  lines.push(
    "  --oa-random-chat-bg: " + (randomEnabled ? "1" : "0") + ";",
    "  --oa-random-chat-seed: " + seed + ";",
    "  --oa-random-chat-opacity: " + randomOpacity + ";",
    "  --oa-chat-bg-count: " + (randomEnabled ? pool.length : 0) + ";"
  )
  if (randomEnabled) {
    for (let i = 0; i < pool.length; i++) {
      lines.push("  --oa-chat-bg-" + i + ': url("' + escapeCssUrl(pool[i]) + '");')
    }
  }
  if (action) {
    lines.push(
      "  --oa-chat-action-seq: " + action.seq + ";",
      "  --oa-chat-action-mode: " + action.mode + ";",
      "  --oa-chat-action-id: " + (action.id || "none") + ";",
      "  --oa-chat-action-image: " + (action.image ? 'url("' + escapeCssUrl(action.image) + '")' : "none") + ";",
      "  --oa-chat-action-video: " + (action.video ? 'url("' + escapeCssUrl(action.video) + '")' : "none") + ";",
      "  --oa-chat-action-opacity: " + action.opacity + ";"
    )
  } else {
    lines.push(
      "  --oa-chat-action-seq: 0;",
      "  --oa-chat-action-mode: none;",
      "  --oa-chat-action-id: none;",
      "  --oa-chat-action-image: none;",
      "  --oa-chat-action-video: none;",
      "  --oa-chat-action-opacity: 1;"
    )
  }
  lines.push("}", "", ...surfaceToneStyles(acrylic))
  const extraRules = readabilityStyles(readability)
  if (extraRules.length) {
    lines.push("", ...extraRules)
  }
  lines.push("")
  return lines.join("\n")
}

async function removeAssets(directory, assets) {
  for (const asset of new Set(assets)) {
    if (!asset || !/^assets\/bg-[a-f0-9]{32}\.(jpg|mp4)$/.test(asset)) continue
    await unlink(join(directory, asset)).catch(() => {})
  }
}

async function writeAtomic(path, content) {
  const pending = path + ".pending"
  await writeFile(pending, content)
  try {
    await rename(pending, path)
  } catch (error) {
    await unlink(pending).catch(() => {})
    throw error
  }
}

async function reloadThemes(directory) {
  try {
    await execute(orcaCLI, ["plugin", "dev", "reload", directory, "--environment", "local", "--json"], {
      windowsHide: true, timeout: 15_000,
    })
  } catch {
    throw new Error("Orca 无法刷新背景主题，请检查 Orca Acrylic Background 是否已加载。")
  }
}

export async function publishAcrylic(
  appearance,
  { directory = backgroundDirectory, reload = true, randomChat, readability, chatAction } = {}
) {
  const path = join(directory, "acrylic-settings.css")
  const previous = await readFile(path, "utf8").catch(() => null)
  const next = acrylicStyles(appearance, randomChat, readability, chatAction)
  const changed = previous !== next
  if (changed) await writeAtomic(path, next)
  try {
    if (reload) await reloadThemes(directory)
  } catch (error) {
    if (changed) {
      if (previous === null) await unlink(path).catch(() => {})
      else await writeAtomic(path, previous)
    }
    throw error
  }
}

export async function publishBackground(media, options, { directory = backgroundDirectory, reload = true } = {}) {
  const changes = await Promise.all(themes.map(async (name) => {
    const path = join(directory, name)
    const previous = await readFile(path, "utf8")
    return { path, previous, theme: JSON.parse(previous) }
  }))
  const previousAssets = changes.flatMap(({ theme }) => [theme.background?.path, theme.background?.videoPath])
  const name = "assets/bg-" + randomUUID().replaceAll("-", "")
  const image = media ? name + ".jpg" : undefined
  const video = media?.video && options.motion ? name + ".mp4" : undefined
  const updated = []

  try {
    const acrylicPath = join(directory, "acrylic-settings.css")
    const previousAcrylic = await readFile(acrylicPath, "utf8").catch(() => "")
    const nextAcrylic = acrylicStyles(options.acrylic, options.randomChat, options.readability, options.chatAction)
    if (previousAcrylic !== nextAcrylic) {
      await writeAtomic(acrylicPath, nextAcrylic)
      updated.push({ path: acrylicPath, previous: previousAcrylic })
    }
    if (media) {
      await mkdir(join(directory, "assets"), { recursive: true })
      await copyFile(media.image, join(directory, image))
      if (video) await copyFile(media.video, join(directory, video))
    }
    for (const change of changes) {
      if (image) {
        change.theme.background = {
          path: image, videoPath: video, opacity: options.opacity / 100, size: "cover", position: "center",
        }
      } else {
        delete change.theme.background
      }
      await writeAtomic(change.path, JSON.stringify(change.theme, null, 2) + "\n")
      updated.push(change)
    }

    if (reload) await reloadThemes(directory)
  } catch (error) {
    for (const { path, previous } of updated) await writeAtomic(path, previous)
    await removeAssets(directory, [image, video])
    throw error
  }

  await removeAssets(directory, previousAssets)
}
