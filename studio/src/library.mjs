import { execFile } from "node:child_process"
import { randomUUID } from "node:crypto"
import { access, mkdir, mkdtemp, realpath, rename, rm, stat } from "node:fs/promises"
import { homedir } from "node:os"
import { basename, dirname, extname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { promisify } from "node:util"

const execute = promisify(execFile)
const imageExtensions = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif", ".bmp"])
const videoExtensions = new Set([".mp4", ".webm", ".mov", ".mkv", ".avi", ".m4v", ".ogv"])

export const dataDirectory = join(process.env.LOCALAPPDATA || homedir(), "OrcaAcrylic")
export const backgroundDirectory = fileURLToPath(new URL("../../background/", import.meta.url))
export const orcaCLI = process.env.ORCA_CLI_COMMAND || (process.env.LOCALAPPDATA
  ? join(process.env.LOCALAPPDATA, "Programs", "orca", "resources", "bin", "orca.exe") : "orca")

function format(path) {
  const extension = extname(path).toLowerCase()
  if (imageExtensions.has(extension)) return "image"
  if (videoExtensions.has(extension)) return "video"
  return null
}

async function ffmpeg(input, output, options) {
  const args = [
    "-nostdin", "-hide_banner", "-loglevel", "error", "-xerror", "-threads", "2", "-protocol_whitelist", "file",
    "-i", input, "-map", "0:v:0", "-an", "-sn", "-dn", ...options, output,
  ]
  const execOpts = { windowsHide: true, encoding: "buffer", timeout: 95_000, maxBuffer: 512 * 1024 }
  const commands = [
    process.env.FFMPEG_PATH,
    "ffmpeg",
    join(dataDirectory, "ffmpeg", "bin", "ffmpeg.exe"),
    process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, "Microsoft", "WinGet", "Links", "ffmpeg.exe") : "",
  ].filter(Boolean)

  let lastError
  for (const command of commands) {
    try {
      const result = await execute(command, args, execOpts)
      return result.stdout
    } catch (error) {
      lastError = error
      if (error.code === "ENOENT") continue
      throw new Error("这份媒体文件无法解码或转换。")
    }
  }
  if (lastError?.code === "ENOENT") throw new Error("找不到 FFmpeg，请先运行 install.bat 或将其加入系统 PATH。")
  throw new Error("这份媒体文件无法解码或转换。")
}

export async function chooseLocalFiles() {
  const pattern = [...imageExtensions, ...videoExtensions].map((extension) => "*" + extension).join(";")
  const script = [
    "$ErrorActionPreference='Stop'",
    "[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)",
    "Add-Type -AssemblyName System.Windows.Forms",
    "$dialog=[System.Windows.Forms.OpenFileDialog]::new()",
    "$dialog.Title='Orca Acrylic - Import local media'",
    "$dialog.CheckFileExists=$true",
    "$dialog.Multiselect=$true",
    "$dialog.Filter='Background files|" + pattern + "'",
    "try { if ($dialog.ShowDialog() -eq 'OK') { [Console]::Write((ConvertTo-Json -Compress -InputObject @($dialog.FileNames))) } } finally { $dialog.Dispose() }",
  ].join("\n")
  const result = await execute("powershell.exe", ["-NoProfile", "-STA", "-NonInteractive", "-Command", script], {
    windowsHide: true, encoding: "utf8", timeout: 110_000,
  })
  const text = result.stdout.trim()
  if (!text) return []
  const parsed = JSON.parse(text)
  return Array.isArray(parsed) ? parsed.filter((item) => typeof item === "string" && item) : (typeof parsed === "string" ? [parsed] : [])
}

function localRecord(record) {
  return record && /^local-[a-f0-9]{32}$/.test(record.id) &&
    typeof record.title === "string" && ["image", "video"].includes(record.kind)
}

export function createLibrary(data = dataDirectory) {
  const media = join(data, "media")

  function cached(key, dynamic) {
    const folder = join(media, key)
    return { folder, image: join(folder, "poster.jpg"), video: dynamic ? join(folder, "motion.mp4") : "" }
  }

  async function exists(path) {
    return access(path).then(() => true, () => false)
  }

  async function prepare(path, key) {
    const input = await realpath(path)
    const kind = format(input)
    if (!kind || !(await stat(input)).isFile()) throw new Error("请选择支持的图片或视频文件。")
    const files = cached(key, kind === "video")
    const cachedFiles = [files.image, files.video].filter(Boolean)
    const complete = (await Promise.all(cachedFiles.map(exists))).every(Boolean)
    if (complete) return files

    await mkdir(media, { recursive: true })
    const stage = await mkdtemp(join(media, "stage-"))
    try {
      const video = files.video && join(stage, "motion.mp4")
      if (video) {
        await ffmpeg(input, video, [
          "-t", "59", "-vf", "scale=1280:720:force_original_aspect_ratio=increase:force_divisible_by=2,crop=1280:720,setsar=1,fps=20",
          "-c:v", "libx264", "-preset", "veryfast", "-threads", "2", "-pix_fmt", "yuv420p",
          "-b:v", "900k", "-maxrate", "950k", "-bufsize", "1900k", "-movflags", "+faststart",
        ])
        if ((await stat(video)).size > 8_000_000) throw new Error("转换后的视频超过 Orca 的 8 MB 限制。")
      }
      const poster = join(stage, "poster.jpg")
      await ffmpeg(video || input, poster, [
        "-vf", "scale=1280:720:force_original_aspect_ratio=increase:force_divisible_by=2,crop=1280:720,setsar=1",
        "-frames:v", "1", "-c:v", "mjpeg", "-q:v", "4",
      ])
      if ((await stat(poster)).size > 2_000_000) throw new Error("背景封面超过 Orca 的 2 MB 限制。")
      await rename(stage, files.folder)
      return files
    } finally {
      const mediaReal = await realpath(media).catch(() => "")
      const stageReal = await realpath(stage).catch(() => "")
      if (mediaReal && stageReal && dirname(stageReal) === mediaReal) {
        await rm(stage, { recursive: true, force: true })
      }
    }
  }

  return {
    list(imported) {
      return {
        items: imported
          .filter(localRecord)
          .slice(0, 500)
          .map(({ id, title, kind }) => ({ id, title, kind, dynamic: kind === "video" })),
      }
    },
    async materialize(id, imported) {
      const local = imported.find((record) => localRecord(record) && record.id === id)
      if (!local) throw new Error("未找到选中的本地背景，请重新导入。")
      const files = cached(local.id, local.kind === "video")
      const required = [files.image, files.video].filter(Boolean)
      const complete = (await Promise.all(required.map(exists))).every(Boolean)
      if (!complete) throw new Error("本地背景缓存已丢失，请重新导入。")
      return files
    },
    async add(path) {
      const id = "local-" + randomUUID().replaceAll("-", "")
      const files = await prepare(path, id)
      return { id, title: basename(path).slice(0, 180), kind: files.video ? "video" : "image" }
    },
    async remove(id) {
      if (typeof id !== "string" || !/^local-[a-f0-9]{32}$/.test(id)) return
      const folder = join(media, id)
      const mediaReal = await realpath(media).catch(() => "")
      const folderReal = await realpath(folder).catch(() => "")
      if (mediaReal && folderReal && dirname(folderReal) === mediaReal) {
        await rm(folderReal, { recursive: true, force: true })
      }
    },
    async imagePool(imported) {
      const urls = []
      for (const record of imported.filter(localRecord).slice(0, 500)) {
        const photo = cached(record.id, false).image
        if (await exists(photo)) urls.push(pathToFileURL(photo).href)
      }
      return urls
    },
    async preview(id, imported) {
      const local = imported.find((record) => localRecord(record) && record.id === id)
      if (!local) return ""
      const photo = cached(local.id, false).image
      if (!(await exists(photo))) return ""
      const bytes = await ffmpeg(photo, "pipe:1", [
        "-vf", "scale=384:-2", "-frames:v", "1", "-c:v", "mjpeg", "-q:v", "5", "-f", "image2pipe",
      ])
      return "data:image/jpeg;base64," + bytes.toString("base64")
    },
  }
}
