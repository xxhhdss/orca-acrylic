import { execFile } from "node:child_process"
import { randomUUID } from "node:crypto"
import { copyFile, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { promisify } from "node:util"
import { backgroundDirectory, orcaCLI } from "./library.mjs"

const execute = promisify(execFile)
const themes = ["themes/light.json", "themes/dark.json"]

export const acrylicDefaults = {
  left: { opacity: 65, blur: 18 },
  right: { opacity: 70, blur: 18 },
  chat: { opacity: 55, blur: 14 },
  composer: { opacity: 55, blur: 18 },
}

export function normalizeAcrylic(input, fallback = acrylicDefaults) {
  function clamp(value, maximum, preset) {
    return Number.isFinite(value) ? Math.round(Math.max(0, Math.min(maximum, value))) : preset
  }
  function surface(name) {
    const preset = fallback?.[name] ?? acrylicDefaults[name]
    return {
      opacity: clamp(input?.[name]?.opacity, 100, preset.opacity),
      blur: clamp(input?.[name]?.blur, 40, preset.blur),
    }
  }
  return {
    left: surface("left"),
    right: surface("right"),
    chat: surface("chat"),
    composer: surface("composer"),
  }
}

function backdropValue(blur, saturate = 1.18) {
  return blur > 0 ? "blur(" + blur + "px) saturate(" + saturate + ")" : "none"
}

function acrylicStyles(appearance) {
  const { left, right, chat, composer } = normalizeAcrylic(appearance)
  return [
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
    "}",
    "",
  ].join("\n")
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

export async function publishAcrylic(appearance, { directory = backgroundDirectory, reload = true } = {}) {
  const path = join(directory, "acrylic-settings.css")
  const previous = await readFile(path, "utf8").catch(() => null)
  const next = acrylicStyles(appearance)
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
    const nextAcrylic = acrylicStyles(options.acrylic)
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
