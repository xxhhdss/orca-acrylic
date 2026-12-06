import { chooseLocalFile, createLibrary } from "./library.mjs"
import { normalizeAcrylic, publishAcrylic, publishBackground } from "./background.mjs"

const defaults = { id: "", opacity: 80, motion: true }

export default function activate(orca) {
  const library = createLibrary()
  let action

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

  function list(state) {
    return { ...library.list(state.imported), selection: state.selection }
  }

  async function save(state) {
    await orca.storage.set("orca-acrylic", state)
    orca.panels.post("acrylic.changed", state.selection)
    return list(state)
  }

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
}
