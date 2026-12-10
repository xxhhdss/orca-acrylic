import { createHash, randomUUID } from "node:crypto"
import * as nodeFs from "node:fs"
import { createRequire } from "node:module"
import { basename, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { Script } from "node:vm"

function loadRawFs() {
  try {
    return createRequire(import.meta.url)("original-fs")
  } catch {
    return nodeFs
  }
}

const rawFs = loadRawFs()
const { existsSync, realpathSync } = rawFs
const { mkdir, readFile, rename, unlink, writeFile } = rawFs.promises

const directory = fileURLToPath(new URL(".", import.meta.url))
const floorRegex = /(max\(\s*var\(\s*--orca-theme-background-surface-opacity\s*,\s*var\(\s*--orca-window-surface-opacity\s*,\s*1\s*\)\s*\)\s*,\s*)(0?\.8)(\s*\))/g
const patchedFloorRegex = /(max\(\s*var\(\s*--orca-theme-background-surface-opacity\s*,\s*var\(\s*--orca-window-surface-opacity\s*,\s*1\s*\)\s*\)\s*,\s*)(0?\.5)(\s*\))/g
const marker = "<!-- Orca Acrylic client patch -->"

function hasOpacityFloor(source) {
  floorRegex.lastIndex = 0
  if (floorRegex.test(source)) return true
  patchedFloorRegex.lastIndex = 0
  return patchedFloorRegex.test(source)
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex")
}

function escapeAttr(value) {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
}

function resolveResourcesDir(explicitDir) {
  if (explicitDir) return explicitDir
  if (process.env.ORCA_RESOURCES_DIR) return process.env.ORCA_RESOURCES_DIR
  if (process.resourcesPath && existsSync(join(process.resourcesPath, "app.asar"))) return process.resourcesPath
  if (process.env.LOCALAPPDATA) return join(process.env.LOCALAPPDATA, "Programs", "orca", "resources")
  throw new Error("Cannot locate Orca resources directory. Set ORCA_RESOURCES_DIR.")
}

function patchChat(source) {
  let count = 0
  const next = source.replace(floorRegex, (_, prefix, value, suffix) => {
    count++
    return prefix + value.replace("8", "5") + suffix
  })
  if (count < 1 || count > 4) {
    throw new Error("Expected 1-4 native chat opacity rules, found " + count + ".")
  }
  return next
}

async function replaceFile(path, data) {
  const temporary = path + ".oa-" + randomUUID()
  await writeFile(temporary, data, { flag: "wx" })
  try {
    await rename(temporary, path)
  } catch (error) {
    await unlink(temporary).catch(() => {})
    throw error
  }
}

export async function runClientPatch({ mode = "--apply", resourcesDir, silent = false } = {}) {
  if (!["--apply", "--restore", "--check"].includes(mode)) {
    throw new Error("Use --apply, --restore or --check.")
  }

  const log = silent ? () => {} : (line) => console.log(line)
  const resources = resolveResourcesDir(resourcesDir)
  const renderer = join(resources, "app.asar.unpacked", "out", "renderer")
  const asar = await readFile(join(resources, "app.asar"))
  const archive = JSON.parse(asar.subarray(16, 16 + asar.readUInt32LE(12)).toString("utf8"))
  const packageFile = archive.files["package.json"]
  const contentStart = 8 + asar.readUInt32LE(4)
  const packageStart = contentStart + Number(packageFile.offset)
  const version = JSON.parse(asar.subarray(packageStart, packageStart + packageFile.size).toString("utf8")).version
  if (!/^1\.4\.\d+$/.test(version)) throw new Error("This patch targets Orca 1.4.x. Found " + version + ".")

  const backup = join(directory, "backups", version)
  const files = archive.files.out.files.renderer.files
  const cssFiles = []
  for (const [name, metadata] of Object.entries(files.assets.files)) {
    if (!name.endsWith(".css") || !metadata.unpacked) continue
    const content = await readFile(join(renderer, "assets", name), "utf8")
    if (hasOpacityFloor(content)) cssFiles.push(name)
  }
  if (cssFiles.length !== 1) {
    throw new Error("Could not identify the native chat stylesheet (matched " + cssFiles.length + ").")
  }
  const [chatCss] = cssFiles

  const surfacesFile = join(directory, "acrylic-surfaces.css")
  const runtimeFile = join(directory, "acrylic-runtime.js")
  await readFile(surfacesFile, "utf8")
  new Script(await readFile(runtimeFile, "utf8"))

  const surfacesUrl = pathToFileURL(surfacesFile).href
  const runtimeUrl = pathToFileURL(runtimeFile).href

  function patchIndex(source, targetSize) {
    if (source.split("</head>").length !== 2 || source.includes(marker)) {
      throw new Error("Cannot safely patch the desktop page.")
    }
    const snippet = [
      marker,
      `<link rel="stylesheet" href="${escapeAttr(surfacesUrl)}">`,
      `<script src="${escapeAttr(runtimeUrl)}"></script>`,
    ].join("\n")
    let compacted = source
      .replace(/\r?\n[ \t]*<!-- CSP is relaxed[^>]*-->/, "")
      .replace(/\r?\n[ \t]+(?=<link\b)/g, "\n")
    let base = compacted.replace("</head>", snippet + "\n</head>")
    let padding = targetSize - Buffer.byteLength(base, "utf8")
    if (padding < 0) {
      compacted = compacted.replace(/\r?\n(?=<link\b)/g, "")
      base = compacted.replace("</head>", snippet + "\n</head>")
      padding = targetSize - Buffer.byteLength(base, "utf8")
    }
    if (padding < 0) {
      compacted = compacted
        .replace(/\r?\n[ \t]+(?=<\/?(?:html|head|body|meta|title|script|div)\b)/g, "")
        .replace(
          /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"\s*\/>/,
          '<meta http-equiv="Content-Security-Policy" content="$1"/>'
        )
      base = compacted.replace("</head>", snippet + "\n</head>")
      padding = targetSize - Buffer.byteLength(base, "utf8")
    }
    if (padding < 0) {
      throw new Error("Patched index.html exceeds original ASAR size limit by " + (-padding) + " bytes.")
    }
    return compacted.replace("</head>", snippet + " ".repeat(padding) + "\n</head>")
  }

  const plans = [
    { relative: join("assets", chatCss), metadata: files.assets.files[chatCss], patch: patchChat },
    { relative: "index.html", metadata: files["index.html"], patch: patchIndex },
  ]
  const changes = []
  for (const { relative, metadata, patch } of plans) {
    const target = join(renderer, relative)
    const saved = join(backup, basename(relative))
    const installed = await readFile(target)
    const original = sha256(installed) === metadata.integrity.hash ? installed : await readFile(saved)
    if (!metadata.unpacked || sha256(original) !== metadata.integrity.hash) {
      throw new Error("The original package hash did not match: " + relative)
    }
    const patched = Buffer.from(patch(original.toString("utf8"), metadata.size), "utf8")
    if (patched.length !== metadata.size) {
      throw new Error("Patched size mismatch for " + relative + ": " + patched.length + " !== " + metadata.size)
    }
    if (!installed.equals(original) && !installed.equals(patched)) {
      const isOwnIndexPatch = relative === "index.html" && installed.toString("utf8").includes(marker)
      if (!isOwnIndexPatch) {
        throw new Error("The file already has a different local patch: " + relative)
      }
    }
    const next = mode === "--restore" ? original : patched
    const beforeHash = sha256(installed)
    const afterHash = sha256(next)
    changes.push({ target, saved, relative, installed, original, next, beforeHash, afterHash, changed: !installed.equals(next) })
    log(relative + " " + beforeHash + " -> " + afterHash)
  }

  let modified = false
  if (mode !== "--check") {
    await mkdir(backup, { recursive: true })
    for (const { saved, original } of changes) {
      try {
        await writeFile(saved, original, { flag: "wx" })
      } catch (error) {
        if (error.code !== "EEXIST" || !(await readFile(saved)).equals(original)) throw error
      }
    }
    const written = []
    try {
      for (const change of changes) {
        const { target, installed, next } = change
        if (!(await readFile(target)).equals(installed)) throw new Error("The client changed during patching.")
        if (installed.equals(next)) continue
        await replaceFile(target, next)
        written.push(change)
        if (!(await readFile(target)).equals(next)) throw new Error("Post-write verification failed.")
      }
    } catch (error) {
      for (const { target, installed } of written.reverse()) await replaceFile(target, installed)
      throw error
    }
    modified = written.length > 0
    log(mode === "--restore" ? "Original client files restored." : "Orca client patch installed.")
    log("Backup: " + backup)
  }

  return {
    version,
    mode,
    backup,
    changed: mode === "--check" ? changes.some((item) => item.changed) : modified,
    files: changes.map(({ relative, beforeHash, afterHash, changed }) => ({ relative, beforeHash, afterHash, changed })),
  }
}

function isDirectRun() {
  if (!process.argv[1]) return false
  try {
    const entry = realpathSync(resolve(process.argv[1]))
    const self = realpathSync(fileURLToPath(import.meta.url))
    return process.platform === "win32" ? entry.toLowerCase() === self.toLowerCase() : entry === self
  } catch {
    return false
  }
}

if (isDirectRun()) {
  await runClientPatch({ mode: process.argv[2] || "--apply" })
}
