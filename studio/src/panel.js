const get = (id) => document.getElementById(id)
const list = get("library")
const preview = get("preview")
const placeholder = get("placeholder")
const status = get("status")
const strength = get("opacity")
const motion = get("motion")
const apply = get("apply")
const clear = get("clear")
const importButton = get("import")
const removeButton = get("remove")
const applyAcrylic = get("acrylic-apply")
const acrylicControls = [
  "left-opacity", "left-blur",
  "right-opacity", "right-blur",
  "chat-opacity", "chat-blur",
  "composer-opacity", "composer-blur",
].map(get)
const bridge = window.orca.plugin
const labels = { image: "图片", video: "视频" }

let items = []
let active = ""
let busy = false
let previewRequest = 0
let patchNotice = ""
let patchError = false

function setStatus(message = "", error = false) {
  status.textContent = message || patchNotice
  status.toggleAttribute("data-error", message ? error : (patchNotice ? patchError : false))
}

function updateControls() {
  importButton.disabled = strength.disabled = motion.disabled = busy
  applyAcrylic.disabled = busy
  for (const input of acrylicControls) input.disabled = busy
  list.disabled = busy || !items.length
  removeButton.disabled = busy || !list.value
  apply.disabled = busy || !list.value
  clear.disabled = busy || !active
  get("current").hidden = !active || active !== list.value
}

function currentOptions() {
  return { opacity: Number(strength.value), motion: motion.checked, acrylic: currentAcrylic() }
}

function currentAcrylic() {
  return {
    left: { opacity: Number(get("left-opacity").value), blur: Number(get("left-blur").value) },
    right: { opacity: Number(get("right-opacity").value), blur: Number(get("right-blur").value) },
    chat: { opacity: Number(get("chat-opacity").value), blur: Number(get("chat-blur").value) },
    composer: { opacity: Number(get("composer-opacity").value), blur: Number(get("composer-blur").value) },
  }
}

function updateAcrylicLabel(input) {
  const output = document.querySelector('output[for="' + input.id + '"]')
  output.value = input.value + (input.id.endsWith("-blur") ? " px" : "%")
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
  active = selection.id
  strength.value = String(selection.opacity)
  get("strength").value = strength.value + "%"
  motion.checked = selection.motion
  if (selection.acrylic) {
    for (const input of acrylicControls) {
      const [side, property] = input.id.split("-")
      const value = selection.acrylic[side]?.[property]
      if (value !== undefined) {
        input.value = String(value)
        updateAcrylicLabel(input)
      }
    }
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
    if (result) accept(result)
    setStatus(name === "acrylic.appearance" ? "亚克力效果已应用。" : "")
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
apply.addEventListener("click", () => void run("正在应用背景…", "acrylic.apply", { id: list.value, ...currentOptions() }))
clear.addEventListener("click", () => void run("正在关闭背景…", "acrylic.clear"))
applyAcrylic.addEventListener("click", () => void run("正在应用亚克力效果…", "acrylic.appearance", currentAcrylic()))
for (const input of acrylicControls) input.addEventListener("input", () => updateAcrylicLabel(input))
bridge.on("acrylic.changed", (selection) => { if (!busy) updateApplied(selection) })
void run("正在读取本地背景库…", "acrylic.list", {})
