import { pathToFileURL } from "node:url"
import { chooseLocalFiles, createLibrary } from "./library.mjs"
import { hasThemeBackground, normalizeAcrylic, normalizeReadability, publishAcrylic, publishBackground } from "./background.mjs"
import { runClientPatch } from "../../client-patch/patch-orca.mjs"

const defaults = { id: "", baseId: "", opacity: 80, motion: true, randomPerChat: false, randomSeed: 0, chatAction: null }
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
    const saved = state?.selection || {}
    const id = typeof saved.id === "string" ? saved.id : ""
    const baseId = typeof saved.baseId === "string" ? saved.baseId : id
    return {
      imported: Array.isArray(state?.imported) ? state.imported : [],
      selection: {
        ...defaults,
        ...saved,
        id,
        baseId,
        randomPerChat: saved.randomPerChat === true,
        randomSeed: Number.isFinite(saved.randomSeed) ? Math.trunc(saved.randomSeed) : 0,
        acrylic: normalizeAcrylic(saved.acrylic),
        readability: normalizeReadability(saved.readability),
        chatAction: saved.chatAction && typeof saved.chatAction === "object" ? saved.chatAction : null,
      },
    }
  }

  function exclusive(fn) {
    if (action) throw new Error("另一项背景操作尚未完成。")
    action = fn().finally(() => { action = undefined })
    return action
  }

  function controls(params, selection) {
    const opacity = Number.isFinite(params?.opacity) ? Math.round(Math.max(0, Math.min(100, params.opacity))) : defaults.opacity
    const randomPerChat = typeof params?.randomPerChat === "boolean" ? params.randomPerChat : selection.randomPerChat === true
    return {
      opacity,
      motion: params?.motion !== false,
      randomPerChat,
      randomSeed: selection.randomSeed || 0,
      acrylic: normalizeAcrylic(params?.acrylic, selection.acrylic),
      readability: normalizeReadability(params?.readability, selection.readability),
    }
  }

  function nextActionSeq(selection) {
    return Math.max(Date.now(), (Number(selection?.chatAction?.seq) || 0) + 1)
  }

  function buildActiveChatAction(id, media, options, selection) {
    return {
      seq: nextActionSeq(selection),
      mode: "active",
      id,
      image: pathToFileURL(media.image).href,
      video: media.video && options.motion ? pathToFileURL(media.video).href : "",
      opacity: options.opacity,
    }
  }

  function buildClearAllAction(selection) {
    return {
      seq: nextActionSeq(selection),
      mode: "clear-all",
      id: "",
      image: "",
      video: "",
      opacity: 100,
    }
  }

  function buildRemoveIdAction(id, selection) {
    return {
      seq: nextActionSeq(selection),
      mode: "remove-id",
      id,
      image: "",
      video: "",
      opacity: 100,
    }
  }

  async function buildRandomChat(state, overrides = {}) {
    const enabled = typeof overrides.enabled === "boolean" ? overrides.enabled : state.selection.randomPerChat === true
    const seed = Number.isFinite(overrides.seed) ? Math.trunc(overrides.seed) : (state.selection.randomSeed || 0)
    const opacity = Number.isFinite(overrides.opacity) ? overrides.opacity : state.selection.opacity
    const pool = enabled ? await library.imagePool(state.imported) : []
    return { enabled, seed, opacity, pool }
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
    const randomChat = await buildRandomChat(state, { enabled: options.randomPerChat, seed: options.randomSeed, opacity: options.opacity })
    const chatAction = buildActiveChatAction(params.id, media, options, state.selection)
    const themeReady = await hasThemeBackground()
    if (!themeReady) {
      await publishBackground(media, { ...options, opacity: 0, motion: false, randomChat, chatAction })
      state.selection = { ...state.selection, id: params.id, baseId: "", ...options, chatAction }
    } else {
      await publishAcrylic(options.acrylic, { randomChat, readability: options.readability, chatAction })
      state.selection = { ...state.selection, id: params.id, ...options, chatAction }
    }
    return save(state)
  }))
  orca.panels.handle("acrylic.applyAll", (params) => exclusive(async () => {
    if (typeof params?.id !== "string" || !params.id) throw new Error("请先选择一份本地背景。")
    const state = await read()
    const media = await library.materialize(params.id, state.imported)
    const options = { ...controls(params, state.selection), randomPerChat: false }
    const randomChat = await buildRandomChat(state, { enabled: false, seed: options.randomSeed, opacity: options.opacity })
    const chatAction = buildClearAllAction(state.selection)
    await publishBackground(media, { ...options, randomChat, chatAction })
    state.selection = { id: params.id, baseId: params.id, ...options, chatAction }
    return save(state)
  }))
  orca.panels.handle("acrylic.import", (params) => exclusive(async () => {
    const paths = await chooseLocalFiles()
    if (!paths.length) return null
    const state = await read()
    const added = []
    for (const filePath of paths) {
      added.push(await library.add(filePath))
    }
    const [primary] = added
    for (let i = added.length - 1; i >= 0; i--) {
      state.imported.unshift(added[i])
    }
    const media = await library.materialize(primary.id, state.imported)
    const options = controls(params, state.selection)
    const randomChat = await buildRandomChat(state, { enabled: options.randomPerChat, seed: options.randomSeed, opacity: options.opacity })
    const chatAction = buildActiveChatAction(primary.id, media, options, state.selection)
    const themeReady = await hasThemeBackground()
    if (!themeReady) {
      await publishBackground(media, { ...options, opacity: 0, motion: false, randomChat, chatAction })
      state.selection = { ...state.selection, id: primary.id, baseId: "", ...options, chatAction }
    } else {
      await publishAcrylic(options.acrylic, { randomChat, readability: options.readability, chatAction })
      state.selection = { ...state.selection, id: primary.id, ...options, chatAction }
    }
    return save(state)
  }))
  orca.panels.handle("acrylic.remove", (params) => exclusive(async () => {
    if (typeof params?.id !== "string" || !params.id) return null
    const state = await read()
    const index = state.imported.findIndex((record) => record?.id === params.id)
    if (index === -1) return list(state)
    state.imported.splice(index, 1)
    const randomChat = await buildRandomChat(state)
    const removingBase = Boolean(state.selection.baseId && state.selection.baseId === params.id)
    if (state.imported.length === 0) {
      const chatAction = buildClearAllAction(state.selection)
      await publishBackground(null, { ...state.selection, randomChat, chatAction })
      state.selection = { ...state.selection, id: "", baseId: "", chatAction }
    } else if (removingBase) {
      const chatAction = buildRemoveIdAction(params.id, state.selection)
      const replacement = state.imported[0]
      const media = await library.materialize(replacement.id, state.imported)
      await publishBackground(media, { ...state.selection, randomChat, chatAction })
      const nextId = state.selection.id === params.id ? replacement.id : state.selection.id
      state.selection = { ...state.selection, id: nextId, baseId: replacement.id, chatAction }
    } else {
      const chatAction = buildRemoveIdAction(params.id, state.selection)
      await publishAcrylic(state.selection.acrylic, { randomChat, readability: state.selection.readability, chatAction })
      const nextId = state.selection.id === params.id ? (state.selection.baseId || "") : state.selection.id
      state.selection = { ...state.selection, id: nextId, chatAction }
    }
    await library.remove(params.id)
    return save(state)
  }))
  orca.panels.handle("acrylic.appearance", (params) => exclusive(async () => {
    const state = await read()
    const acrylic = normalizeAcrylic(params, state.selection.acrylic)
    const randomChat = await buildRandomChat(state)
    await publishAcrylic(acrylic, {
      randomChat,
      readability: state.selection.readability,
      chatAction: state.selection.chatAction,
    })
    state.selection = { ...state.selection, acrylic }
    return save(state)
  }))
  orca.panels.handle("acrylic.readability", (params) => exclusive(async () => {
    const state = await read()
    const readability = normalizeReadability(params, state.selection.readability)
    const randomChat = await buildRandomChat(state)
    await publishAcrylic(state.selection.acrylic, {
      randomChat,
      readability,
      chatAction: state.selection.chatAction,
    })
    state.selection = { ...state.selection, readability }
    return save(state)
  }))
  orca.panels.handle("acrylic.random", (params) => exclusive(async () => {
    const state = await read()
    const enabled = params?.enabled === true
    const opacity = Number.isFinite(params?.opacity) ? Math.round(Math.max(0, Math.min(100, params.opacity))) : state.selection.opacity
    const seed = enabled ? (state.selection.randomSeed || Date.now()) : state.selection.randomSeed
    const randomChat = await buildRandomChat(state, { enabled, seed, opacity })
    const themeReady = await hasThemeBackground()
    if (enabled && !themeReady && state.imported.length > 0) {
      const first = state.imported[0]
      const media = await library.materialize(first.id, state.imported)
      await publishBackground(media, { ...state.selection, opacity: 0, motion: false, randomPerChat: true, randomSeed: seed, randomChat })
      state.selection = { ...state.selection, id: state.selection.id || first.id, baseId: "", opacity, randomPerChat: true, randomSeed: seed }
    } else {
      await publishAcrylic(state.selection.acrylic, {
        randomChat,
        readability: state.selection.readability,
        chatAction: state.selection.chatAction,
      })
      state.selection = { ...state.selection, opacity, randomPerChat: enabled, randomSeed: seed }
    }
    return save(state)
  }))
  orca.panels.handle("acrylic.reshuffle", (params) => exclusive(async () => {
    const state = await read()
    const opacity = Number.isFinite(params?.opacity) ? Math.round(Math.max(0, Math.min(100, params.opacity))) : state.selection.opacity
    const seed = Math.max(Date.now(), (state.selection.randomSeed || 0) + 1)
    const randomChat = await buildRandomChat(state, { enabled: true, seed, opacity })
    if (!randomChat.pool.length) throw new Error("本地背景库中还没有可用的图片，请先导入本地文件。")
    const chatAction = buildClearAllAction(state.selection)
    const themeReady = await hasThemeBackground()
    if (!themeReady && state.imported.length > 0) {
      const first = state.imported[0]
      const media = await library.materialize(first.id, state.imported)
      await publishBackground(media, { ...state.selection, opacity: 0, motion: false, randomPerChat: true, randomSeed: seed, randomChat, chatAction })
      state.selection = { ...state.selection, id: state.selection.id || first.id, baseId: "", opacity, randomPerChat: true, randomSeed: seed, chatAction }
    } else {
      await publishAcrylic(state.selection.acrylic, {
        randomChat,
        readability: state.selection.readability,
        chatAction,
      })
      state.selection = { ...state.selection, opacity, randomPerChat: true, randomSeed: seed, chatAction }
    }
    return save(state)
  }))
  orca.panels.handle("acrylic.clear", () => exclusive(async () => {
    const state = await read()
    const randomChat = await buildRandomChat(state)
    const chatAction = buildClearAllAction(state.selection)
    await publishBackground(null, { ...state.selection, randomChat, chatAction })
    state.selection = { ...state.selection, id: "", baseId: "", chatAction }
    return save(state)
  }))

  void ensureClientPatch({ trigger: "startup" })
}
