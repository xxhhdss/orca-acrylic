const get = (id) => document.getElementById(id)
const list = get("library")
const preview = get("preview")
const placeholder = get("placeholder")
const status = get("status")
const strength = get("opacity")
const motion = get("motion")
const randomPerChat = get("random-per-chat")
const apply = get("apply")
const applyAll = get("apply-all")
const reshuffle = get("reshuffle")
const clear = get("clear")
const importButton = get("import")
const removeButton = get("remove")
const applyAcrylic = get("acrylic-apply")
const resetAcrylicColor = get("acrylic-color-reset")
const globalTone = get("global-tone")
const globalToneOutput = get("global-tone-output")
const globalTintPicker = get("global-tint-picker")
const globalTintLabel = get("global-tint-label")
const globalTintSwatches = Array.from(document.querySelectorAll("[data-global-tint]"))
const bubbleEnabled = get("bubble-enabled")
const acrylicRegions = ["left", "right", "chat", "composer", "bubble"]
const acrylicRangeControls = acrylicRegions.flatMap((region) => [
  get(region + "-opacity"),
  get(region + "-blur"),
  get(region + "-tone"),
])
const acrylicTintControls = acrylicRegions.map((region) => get(region + "-tint"))
const clearTintButtons = Array.from(document.querySelectorAll("[data-clear-tint]"))
const acrylicControls = [
  globalTone,
  globalTintPicker,
  bubbleEnabled,
  ...acrylicRangeControls,
  ...acrylicTintControls,
]
const applyReadability = get("readability-apply")
const presetReadability = get("readability-preset")
const resetReadability = get("readability-reset")
const fontPreset = get("text-font-preset")
const fontCustomField = get("text-font-custom-field")
const fontCustom = get("text-font-custom")
const inlineCodeStyle = get("text-inline-code-style")
const inlineCodeColorRow = get("text-inline-code-color-row")
const inlineCodeColor = get("text-inline-code-color")
const inlineCodeColorLabel = get("text-inline-code-color-label")
const readabilityRangeControls = [
  "text-contrast",
  "text-halo",
  "text-stroke",
  "text-size-delta",
  "text-letter-spacing",
].map(get)
const readabilityControls = [
  ...readabilityRangeControls,
  get("text-icon-halo"),
  inlineCodeStyle,
  inlineCodeColor,
  get("text-weight"),
  fontPreset,
  fontCustom,
]
const presetFontValues = new Set(
  Array.from(fontPreset.options)
    .map((option) => option.value)
    .filter((value) => value !== "__custom__")
)
const recommendedReadability = {
  contrast: 80,
  halo: 70,
  stroke: 0.5,
  iconHalo: true,
  fontWeight: 500,
  fontFamily: "Noto Sans SC",
  fontSizeDelta: 0.5,
  letterSpacing: 0.01,
  inlineCodeStyle: "colorful",
  inlineCodeColor: "#6D28D9",
}
const defaultReadability = {
  contrast: 0,
  halo: 0,
  stroke: 0,
  iconHalo: false,
  fontWeight: 0,
  fontFamily: "",
  fontSizeDelta: 0,
  letterSpacing: 0,
  inlineCodeStyle: "native",
  inlineCodeColor: "#6D28D9",
}

const bridge = window.orca.plugin
const labels = { image: "图片", video: "视频" }

let items = []
let active = ""
let hasBackground = false
let busy = false
let previewRequest = 0
let patchNotice = ""
let patchError = false

function setStatus(message = "", error = false) {
  status.textContent = message || patchNotice
  status.toggleAttribute("data-error", message ? error : (patchNotice ? patchError : false))
}

function updateControls() {
  importButton.disabled = strength.disabled = motion.disabled = randomPerChat.disabled = busy
  applyAcrylic.disabled = resetAcrylicColor.disabled = busy
  applyReadability.disabled = presetReadability.disabled = resetReadability.disabled = busy
  for (const input of acrylicControls) input.disabled = busy
  for (const btn of globalTintSwatches) btn.disabled = busy
  for (const btn of clearTintButtons) btn.disabled = busy
  for (const input of readabilityControls) input.disabled = busy
  list.disabled = busy || !items.length
  removeButton.disabled = busy || !list.value
  apply.disabled = busy || !list.value
  applyAll.disabled = busy || !list.value
  reshuffle.hidden = !randomPerChat.checked
  reshuffle.disabled = busy || !randomPerChat.checked || !items.length
  clear.disabled = busy || !hasBackground
  get("current").hidden = !active || active !== list.value
  fontCustomField.hidden = fontPreset.value !== "__custom__"
  inlineCodeColorRow.hidden = inlineCodeStyle.value !== "custom"
}

function formatToneLabel(value) {
  const num = Number(value)
  if (!Number.isFinite(num) || num === 0) return "标准"
  return num < 0 ? "更深 " + Math.abs(num) : "更浅 " + num
}

function setGlobalTintUI(hex) {
  const clean = typeof hex === "string" ? hex.trim().toUpperCase() : ""
  globalTintPicker.dataset.tint = clean
  globalTintPicker.classList.toggle("is-auto", !clean)
  if (clean) globalTintPicker.value = clean.toLowerCase()
  globalTintLabel.textContent = clean || "跟随主题"
  for (const btn of globalTintSwatches) {
    btn.classList.toggle("is-active", (btn.dataset.globalTint || "").toUpperCase() === clean)
  }
  for (const region of acrylicRegions) {
    const picker = get(region + "-tint")
    if (!picker.dataset.tint) {
      picker.value = (clean || "#0E1117").toLowerCase()
    }
  }
}

function setRegionTintUI(region, hex) {
  const clean = typeof hex === "string" ? hex.trim().toUpperCase() : ""
  const picker = get(region + "-tint")
  const label = get(region + "-tint-label")
  const clearBtn = document.querySelector('[data-clear-tint="' + region + '"]')
  picker.dataset.tint = clean
  picker.classList.toggle("is-auto", !clean)
  picker.value = (clean || globalTintPicker.dataset.tint || "#0E1117").toLowerCase()
  label.textContent = clean || "跟随全局"
  if (clearBtn) clearBtn.hidden = !clean
}

function syncGlobalToneUI() {
  const tones = acrylicRegions.map((region) => Number(get(region + "-tone").value))
  const uniform = tones.every((value) => value === tones[0])
  if (uniform) {
    globalTone.value = String(tones[0])
    globalToneOutput.value = formatToneLabel(tones[0])
  } else {
    const avg = Math.round(tones.reduce((sum, value) => sum + value, 0) / tones.length / 5) * 5
    globalTone.value = String(avg)
    globalToneOutput.value = "分区域"
  }
}

function currentAcrylic() {
  const regionConfig = (region) => ({
    opacity: Number(get(region + "-opacity").value),
    blur: Number(get(region + "-blur").value),
    tone: Number(get(region + "-tone").value),
    tint: get(region + "-tint").dataset.tint || "",
  })
  return {
    globalTint: globalTintPicker.dataset.tint || "",
    left: regionConfig("left"),
    right: regionConfig("right"),
    chat: regionConfig("chat"),
    composer: regionConfig("composer"),
    bubble: {
      enabled: bubbleEnabled.checked,
      ...regionConfig("bubble"),
    },
  }
}

function currentReadability() {
  const fontFamily = fontPreset.value === "__custom__" ? fontCustom.value.trim() : fontPreset.value
  return {
    contrast: Number(get("text-contrast").value),
    halo: Number(get("text-halo").value),
    stroke: Number(get("text-stroke").value),
    iconHalo: get("text-icon-halo").checked,
    fontWeight: Number(get("text-weight").value),
    fontFamily,
    fontSizeDelta: Number(get("text-size-delta").value),
    letterSpacing: Number(get("text-letter-spacing").value),
    inlineCodeStyle: inlineCodeStyle.value,
    inlineCodeColor: inlineCodeColor.value.toUpperCase(),
  }
}

function currentOptions() {
  return {
    opacity: Number(strength.value),
    motion: motion.checked,
    randomPerChat: randomPerChat.checked,
    acrylic: currentAcrylic(),
    readability: currentReadability(),
  }
}

function updateAcrylicLabel(input) {
  const output = document.querySelector('output[for="' + input.id + '"]')
  if (!output) return
  if (input.id.endsWith("-tone")) {
    output.value = formatToneLabel(input.value)
  } else {
    output.value = input.value + (input.id.endsWith("-blur") ? " px" : "%")
  }
}

function updateReadabilityLabel(input) {
  const output = document.querySelector('output[for="' + input.id + '"]')
  if (!output) return
  const num = Number(input.value)
  if (input.id === "text-contrast") {
    output.value = num === 0 ? "默认" : num + "%"
  } else if (input.id === "text-halo") {
    output.value = num === 0 ? "关闭" : num + "%"
  } else if (input.id === "text-stroke") {
    output.value = num === 0 ? "关闭" : num + " px"
  } else if (input.id === "text-size-delta") {
    output.value = num === 0 ? "默认" : (num > 0 ? "+" + num : String(num)) + " px"
  } else if (input.id === "text-letter-spacing") {
    output.value = num === 0 ? "默认" : num + " em"
  }
}

function applyReadabilityToForm(values) {
  const r = { ...defaultReadability, ...(values || {}) }
  get("text-contrast").value = String(r.contrast)
  get("text-halo").value = String(r.halo)
  get("text-stroke").value = String(r.stroke)
  get("text-icon-halo").checked = r.iconHalo === true
  get("text-weight").value = String(r.fontWeight)
  get("text-size-delta").value = String(r.fontSizeDelta)
  get("text-letter-spacing").value = String(r.letterSpacing)
  const family = typeof r.fontFamily === "string" ? r.fontFamily.trim() : ""
  if (presetFontValues.has(family)) {
    fontPreset.value = family
    fontCustom.value = ""
  } else {
    fontPreset.value = "__custom__"
    fontCustom.value = family
  }
  fontCustomField.hidden = fontPreset.value !== "__custom__"
  inlineCodeStyle.value = r.inlineCodeStyle || "colorful"
  const codeHex = typeof r.inlineCodeColor === "string" && /^#[0-9a-f]{6}$/i.test(r.inlineCodeColor)
    ? r.inlineCodeColor.toUpperCase()
    : "#6D28D9"
  inlineCodeColor.value = codeHex.toLowerCase()
  inlineCodeColorLabel.textContent = codeHex
  inlineCodeColorRow.hidden = inlineCodeStyle.value !== "custom"
  for (const input of readabilityRangeControls) updateReadabilityLabel(input)
}

async function showPreview() {
  const id = list.value
  const item = items.find((entry) => entry.id === id)
  const request = ++previewRequest
  get("caption").hidden = !item
  get("type").textContent = item ? (labels[item.kind] || item.kind) : ""
  preview.hidden = true
  preview.removeAttribute("src")
  placeholder.hidden = false
  placeholder.textContent = item ? "正在加载预览…" : "点击上方“导入本地文件”添加图片或视频"
  updateControls()
  if (!id) return

  try {
    const { image } = await bridge.request("acrylic.preview", { id })
    if (request !== previewRequest) return
    if (image.startsWith("data:image/jpeg;base64,")) {
      preview.alt = item.title
      preview.src = image
      preview.hidden = false
      placeholder.hidden = true
    } else {
      placeholder.textContent = "此背景没有预览"
    }
  } catch {
    if (request === previewRequest) placeholder.textContent = "暂时无法显示预览"
  }
}

function updateApplied(selection) {
  active = selection.id || ""
  hasBackground = Boolean(selection.id || selection.baseId)
  strength.value = String(selection.opacity)
  get("strength").value = strength.value + "%"
  motion.checked = selection.motion
  randomPerChat.checked = selection.randomPerChat === true
  if (selection.acrylic) {
    setGlobalTintUI(selection.acrylic.globalTint || "")
    bubbleEnabled.checked = selection.acrylic.bubble?.enabled !== false
    for (const region of acrylicRegions) {
      const config = selection.acrylic[region]
      if (!config) continue
      for (const property of ["opacity", "blur", "tone"]) {
        const input = get(region + "-" + property)
        const value = config[property]
        if (input && value !== undefined) {
          input.value = String(value)
          updateAcrylicLabel(input)
        }
      }
      setRegionTintUI(region, config.tint || "")
    }
    syncGlobalToneUI()
  }
  if (selection.readability) {
    applyReadabilityToForm(selection.readability)
  }
  updateControls()
}

function accept(result) {
  const choice = result.selection.id || list.value
  items = result.items
  if (result.patch?.status === "patched") {
    patchNotice = "已为 Orca " + result.patch.version + " 自动应用补丁，重载或重启窗口后生效。"
    patchError = false
  } else if (result.patch?.status === "error") {
    patchNotice = "客户端自动补丁失败：" + result.patch.error
    patchError = true
  } else {
    patchNotice = ""
    patchError = false
  }
  list.replaceChildren()
  for (const item of items) {
    list.append(new Option(item.title, item.id))
  }
  if (items.some((entry) => entry.id === choice)) list.value = choice
  updateApplied(result.selection)
  void showPreview()
}

async function run(label, name, input) {
  if (busy) return
  busy = true
  updateControls()
  setStatus(label)
  try {
    const result = await bridge.request(name, input, { timeoutMs: 120_000 })
    if (result) {
      accept(result)
      if (name === "acrylic.appearance") setStatus("亚克力效果已应用。")
      else if (name === "acrylic.readability") setStatus("文字清晰度设置已应用。")
      else if (name === "acrylic.apply") setStatus("已将背景应用到当前选中的聊天窗口。")
      else if (name === "acrylic.import") setStatus("已导入并将背景应用到当前选中的聊天窗口。")
      else if (name === "acrylic.applyAll") setStatus("已将背景设为全部聊天默认背景。")
      else if (name === "acrylic.reshuffle") setStatus("已为所有聊天界面重新随机背景。")
      else if (name === "acrylic.random") setStatus(randomPerChat.checked ? (items.length < 2 ? "已开启随机背景，多导入几张图片效果更丰富。" : "已开启每个聊天随机背景。") : "已关闭每个聊天随机背景。")
      else setStatus("")
    } else {
      setStatus("")
    }
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "背景操作失败。", true)
  } finally {
    busy = false
    updateControls()
  }
}

list.addEventListener("change", () => void showPreview())
strength.addEventListener("input", () => { get("strength").value = strength.value + "%" })
importButton.addEventListener("click", () => void run("正在导入本地文件…", "acrylic.import", currentOptions()))
removeButton.addEventListener("click", () => void run("正在移除选中背景…", "acrylic.remove", { id: list.value }))
apply.addEventListener("click", () => void run("正在应用到当前聊天…", "acrylic.apply", { id: list.value, ...currentOptions() }))
applyAll.addEventListener("click", () => void run("正在应用到全部聊天…", "acrylic.applyAll", { id: list.value, ...currentOptions() }))
randomPerChat.addEventListener("change", () => void run("正在更新随机背景设置…", "acrylic.random", { enabled: randomPerChat.checked, opacity: Number(strength.value) }))
reshuffle.addEventListener("click", () => void run("正在重新随机背景…", "acrylic.reshuffle", { opacity: Number(strength.value) }))
clear.addEventListener("click", () => void run("正在关闭背景…", "acrylic.clear"))
applyAcrylic.addEventListener("click", () => void run("正在应用亚克力效果…", "acrylic.appearance", currentAcrylic()))
resetAcrylicColor.addEventListener("click", () => {
  setGlobalTintUI("")
  for (const region of acrylicRegions) {
    const toneInput = get(region + "-tone")
    toneInput.value = "0"
    updateAcrylicLabel(toneInput)
    setRegionTintUI(region, "")
  }
  syncGlobalToneUI()
  void run("正在重置颜色深度与底色…", "acrylic.appearance", currentAcrylic())
})
globalTone.addEventListener("input", () => {
  for (const region of acrylicRegions) {
    const toneInput = get(region + "-tone")
    toneInput.value = globalTone.value
    updateAcrylicLabel(toneInput)
  }
  globalToneOutput.value = formatToneLabel(globalTone.value)
})
globalTintPicker.addEventListener("input", () => setGlobalTintUI(globalTintPicker.value))
for (const btn of globalTintSwatches) {
  btn.addEventListener("click", () => setGlobalTintUI(btn.dataset.globalTint || ""))
}
for (const region of acrylicRegions) {
  const picker = get(region + "-tint")
  picker.addEventListener("input", () => setRegionTintUI(region, picker.value))
}
for (const btn of clearTintButtons) {
  btn.addEventListener("click", () => setRegionTintUI(btn.dataset.clearTint, ""))
}
applyReadability.addEventListener("click", () => void run("正在应用文字清晰度…", "acrylic.readability", currentReadability()))
presetReadability.addEventListener("click", () => {
  applyReadabilityToForm(recommendedReadability)
  void run("正在应用推荐清晰预设…", "acrylic.readability", currentReadability())
})
resetReadability.addEventListener("click", () => {
  applyReadabilityToForm(defaultReadability)
  void run("正在恢复默认文字样式…", "acrylic.readability", currentReadability())
})
fontPreset.addEventListener("change", () => {
  fontCustomField.hidden = fontPreset.value !== "__custom__"
  if (!fontCustomField.hidden) fontCustom.focus()
})
inlineCodeStyle.addEventListener("change", () => {
  inlineCodeColorRow.hidden = inlineCodeStyle.value !== "custom"
})
inlineCodeColor.addEventListener("input", () => {
  inlineCodeColorLabel.textContent = inlineCodeColor.value.toUpperCase()
})
for (const input of acrylicRangeControls) {
  input.addEventListener("input", () => {
    updateAcrylicLabel(input)
    if (input.id.endsWith("-tone")) syncGlobalToneUI()
  })
}
for (const input of readabilityRangeControls) input.addEventListener("input", () => updateReadabilityLabel(input))
bridge.on("acrylic.changed", (selection) => { if (!busy) updateApplied(selection) })
void run("正在读取本地背景库…", "acrylic.list", {})
