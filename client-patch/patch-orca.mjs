import { createHash, randomUUID } from "node:crypto"
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises"
import { basename, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { Script } from "node:vm"

const directory = fileURLToPath(new URL(".", import.meta.url))
const resources = process.env.ORCA_RESOURCES_DIR
  || join(process.env.LOCALAPPDATA, "Programs", "orca", "resources")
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
const floor = "max(var(--orca-theme-background-surface-opacity,var(--orca-window-surface-opacity,1)), .8)"
const patchedFloor = floor.replace(".8)", ".5)")
const cssFiles = []
for (const [name, metadata] of Object.entries(files.assets.files)) {
  if (!name.endsWith(".css") || !metadata.unpacked) continue
  const content = await readFile(join(renderer, "assets", name), "utf8")
  if (content.includes(floor) || content.includes(patchedFloor)) cssFiles.push(name)
}
if (cssFiles.length !== 1) {
  throw new Error("Could not identify the native chat stylesheet (matched " + cssFiles.length + ").")
}
const [chatCss] = cssFiles
const mode = process.argv[2] || "--apply"
if (!["--apply", "--restore", "--check"].includes(mode)) throw new Error("Use --apply, --restore or --check.")

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex")
}

function patchChat(source) {
  if (source.split(floor).length !== 3) throw new Error("The two native chat opacity rules did not match.")
  return source.replaceAll(floor, patchedFloor)
}

const marker = "<!-- Orca Acrylic client patch -->"
const surfacesFile = join(directory, "acrylic-surfaces.css")
const runtimeFile = join(directory, "acrylic-runtime.js")
await readFile(surfacesFile, "utf8")
new Script(await readFile(runtimeFile, "utf8"))

function escapeAttr(value) {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
}

const surfacesUrl = pathToFileURL(surfacesFile).href
const runtimeUrl = pathToFileURL(runtimeFile).href

function patchIndex(source, targetSize) {
  if (source.split("</head>").length !== 2 || source.includes(marker)) throw new Error("Cannot safely patch the desktop page.")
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
  changes.push({ target, saved, relative, installed, original, next })
  console.log(relative + " " + sha256(installed) + " -> " + sha256(next))
}

async function replace(path, data) {
  const temporary = path + ".oa-" + randomUUID()
  await writeFile(temporary, data, { flag: "wx" })
  try {
    await rename(temporary, path)
  } catch (error) {
    await unlink(temporary).catch(() => {})
    throw error
  }
}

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
      await replace(target, next)
      written.push(change)
      if (!(await readFile(target)).equals(next)) throw new Error("Post-write verification failed.")
    }
  } catch (error) {
    for (const { target, installed } of written.reverse()) await replace(target, installed)
    throw error
  }
  console.log(mode === "--restore" ? "Original client files restored." : "Orca client patch installed.")
  console.log("Backup: " + backup)
}
