import { chooseLocalFile, createLibrary } from "./library.mjs"
import { normalizeAcrylic, publishAcrylic, publishBackground } from "./background.mjs"
import { runClientPatch } from "../../client-patch/patch-orca.mjs"

const defaults = { id: "", opacity: 80, motion: true }
const patchStatusItem = "patch-status"

function sanitizeText(text, maxLength = 250) {
  return String(text ?? "").replace(/[\r\n\t]+/g, " ").trim().slice(0, maxLength)
}

export default function activate(orca) {
  const library = createLibrary()
  let action
  let patchRun
  let patchState = { status: "idle", version: "", changed: false, error: "" }

  async function updateStatusBar(update) {
    if (!orca.host?.has?.("statusBar.update")) return
    try {
      await orca.host.call("statusBar.update", { id: patchStatusItem, ...update })
    } catch (error) {
      orca.log?.("statusBar.update failed: " + (error instanceof Error ? error.message : String(error)))
    }
  }

  function ensureClientPatch({ trigger = "startup" } = {}) {
    if (patchRun) return patchRun
    patchRun = (async () => {
      try {
        const result = await runClientPatch({ mode: "--apply", silent: true })
        if (result.changed) {
          patchState = { status: "patched", version: result.version, changed: true, error: "" }
          orca.log?.("Auto-patched Orca " + result.version + " (" + trigger + "); reload window to apply.")
          await updateStatusBar({
            visible: true,
            icon: "refresh",
            tone: "accent",
            text: sanitizeText("补丁已更新 (" + result.version + ")", 64),
            tooltip: sanitizeText("检测到 Orca 更新至 " + result.version + "，已自动备份并应用亚克力补丁。请重载或重启 Orca 窗口生效（点击可重新检查并隐藏提示）。", 256),
          })
          return "已为 Orca " + result.version + " 自动应用亚克力补丁，请重载或重启 Orca 窗口使其生效。"
        }
        patchState = { status: "ok", version: result.version, changed: false, error: "" }
        await updateStatusBar({ visible: false })
        return trigger === "command" ? "Orca " + result.version + " 客户端补丁已就绪。" : ""
      } catch (error) {
        const message = sanitizeText(error instanceof Error ? error.message : String(error), 200)
        patchState = { status: "error", version: "", changed: false, error: message }
        orca.log?.("Auto-patch failed (" + trigger + "): " + message)
        await updateStatusBar({
          visible: true,
          icon: "warning",
          tone: "warning",
          text: "亚克力补丁需适配",
          tooltip: sanitizeText("自动应用客户端补丁失败：" + message, 256),
        })
        return "自动补丁失败：" + message
      }
    })().finally(() => { patchRun = undefined })
    return patchRun
  }

  async function read() {
    const state = await orca.storage.get("orca-acrylic")
    return {
      imported: Array.isArray(state?.imported) ? state.imported : [],
      selection: { ...defaults, ...state?.selection, acrylic: normalizeAcrylic(state?.selection?.acrylic) },
    }
  }

  function exclusive(fn) {
    if (action) throw new Error("另一项背景操作尚未完成。")
    action = fn().finally(() => { action = undefined })
    return action
  }

  function controls(params, selection) {
    const opacity = Number.isFinite(params?.opacity) ? Math.round(Math.max(0, Math.min(100, params.opacity))) : defaults.opacity
    return { opacity, motion: params?.motion !== false, acrylic: normalizeAcrylic(params?.acrylic, selection.acrylic) }
  }

  async function list(state) {
    if (patchRun) await patchRun.catch(() => {})
    return { ...library.list(state.imported), selection: state.selection, patch: patchState }
  }

  async function save(state) {
    await orca.storage.set("orca-acrylic", state)
    orca.panels.post("acrylic.changed", state.selection)
    return list(state)
  }

  orca.commands?.register?.("acrylic.repatch", () => ensureClientPatch({ trigger: "command" }))
  orca.panels.handle("acrylic.list", async () => list(await read()))
  orca.panels.handle("acrylic.preview", async (params) => {
    if (typeof params?.id !== "string" || !params.id) return { image: "" }
    return { image: await library.preview(params.id, (await read()).imported) }
  })
  orca.panels.handle("acrylic.apply", (params) => exclusive(async () => {
    if (typeof params?.id !== "string" || !params.id) throw new Error("请先选择一份本地背景。")
    const state = await read()
    const media = await library.materialize(params.id, state.imported)
    const options = controls(params, state.selection)
    await publishBackground(media, options)
    state.selection = { id: params.id, ...options }
    return save(state)
  }))
  orca.panels.handle("acrylic.import", (params) => exclusive(async () => {
    const path = await chooseLocalFile()
    if (!path) return null
    const state = await read()
    const record = await library.add(path)
    state.imported.unshift(record)
    const media = await library.materialize(record.id, state.imported)
    const options = controls(params, state.selection)
    await publishBackground(media, options)
    state.selection = { id: record.id, ...options }
    return save(state)
  }))
  orca.panels.handle("acrylic.remove", (params) => exclusive(async () => {
    if (typeof params?.id !== "string" || !params.id) return null
    const state = await read()
    const index = state.imported.findIndex((record) => record?.id === params.id)
    if (index === -1) return list(state)
    state.imported.splice(index, 1)
    if (state.selection.id === params.id) {
      await publishBackground(null, state.selection)
      state.selection = { ...state.selection, id: "" }
    }
    await library.remove(params.id)
    return save(state)
  }))
  orca.panels.handle("acrylic.appearance", (params) => exclusive(async () => {
    const state = await read()
    const acrylic = normalizeAcrylic(params, state.selection.acrylic)
    await publishAcrylic(acrylic)
    state.selection = { ...state.selection, acrylic }
    return save(state)
  }))
  orca.panels.handle("acrylic.clear", () => exclusive(async () => {
    const state = await read()
    await publishBackground(null, state.selection)
    state.selection = { ...state.selection, id: "" }
    return save(state)
  }))

  void ensureClientPatch({ trigger: "startup" })
}
