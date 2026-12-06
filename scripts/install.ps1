param(
  [switch]$CheckOnly,
  [switch]$NoPause,
  [switch]$Restore,
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$ExtraArgs
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]::Tls13
} catch {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
}

if ($ExtraArgs) {
  foreach ($arg in $ExtraArgs) {
    if ($arg -ieq "--check") { $CheckOnly = $true }
    elseif ($arg -ieq "--restore") { $Restore = $true }
  }
}

$RootDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$DataDir = Join-Path ($env:LOCALAPPDATA) "OrcaAcrylic"
$LocalFfmpegBin = Join-Path $DataDir "ffmpeg\bin"

function Write-Banner {
  Write-Host "========================================" -ForegroundColor Cyan
  Write-Host "       Orca Acrylic 一键部署脚本        " -ForegroundColor Cyan
  Write-Host "========================================" -ForegroundColor Cyan
  Write-Host ""
}

function Write-Step($Index, $Total, $Message) {
  Write-Host "[$Index/$Total] $Message" -ForegroundColor Yellow
}

function Write-Ok($Message) {
  Write-Host "  [OK] $Message" -ForegroundColor Green
}

function Write-Info($Message) {
  Write-Host "  [..] $Message" -ForegroundColor Gray
}

function Write-Warn($Message) {
  Write-Host "  [!] $Message" -ForegroundColor DarkYellow
}

function Refresh-SessionPath {
  $machinePath = [Environment]::GetEnvironmentVariable("Path", "Machine")
  $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
  $extraDirs = @(
    (Join-Path $env:ProgramFiles "nodejs"),
    (Join-Path $env:LOCALAPPDATA "Programs\nodejs"),
    (Join-Path $env:LOCALAPPDATA "Microsoft\WinGet\Links"),
    $LocalFfmpegBin
  ) | Where-Object { $_ -and (Test-Path $_) }

  $parts = @()
  foreach ($segment in @($machinePath, $userPath, ($extraDirs -join ";"))) {
    if (-not $segment) { continue }
    foreach ($entry in ($segment -split ";")) {
      $trimmed = $entry.Trim()
      if ($trimmed -and ($parts -notcontains $trimmed)) {
        $parts += $trimmed
      }
    }
  }
  $env:Path = $parts -join ";"
}

function Add-UserPathEntry($Directory) {
  if (-not $Directory -or -not (Test-Path $Directory)) { return }
  $current = [Environment]::GetEnvironmentVariable("Path", "User")
  $entries = @()
  if ($current) {
    $entries = $current -split ";" | ForEach-Object { $_.Trim() } | Where-Object { $_ }
  }
  $exists = $false
  foreach ($e in $entries) {
    if ($e.TrimEnd("\") -ieq $Directory.TrimEnd("\")) {
      $exists = $true
      break
    }
  }
  if (-not $exists) {
    $updated = ($entries + $Directory) -join ";"
    [Environment]::SetEnvironmentVariable("Path", $updated, "User")
    Write-Info "已将 $Directory 添加到当前用户 PATH。"
  }
  Refresh-SessionPath
}

function Invoke-NativeCapture($FilePath, [string[]]$Arguments) {
  $prevPref = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    $output = & $FilePath @Arguments 2>&1
    $code = $LASTEXITCODE
    return @{
      ExitCode = $code
      Lines = @($output | ForEach-Object { $_.ToString() })
      Text = ($output | Out-String).Trim()
    }
  } finally {
    $ErrorActionPreference = $prevPref
  }
}

function Invoke-NativePassthrough($FilePath, [string[]]$Arguments) {
  $prevPref = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    & $FilePath @Arguments
    return $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $prevPref
  }
}

function Test-WingetAvailable {
  return [bool](Get-Command winget -ErrorAction SilentlyContinue)
}

function Find-Node {
  Refresh-SessionPath
  $candidates = @()
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd -and $cmd.Source) { $candidates += $cmd.Source }
  $candidates += @(
    (Join-Path $env:ProgramFiles "nodejs\node.exe"),
    (Join-Path $env:LOCALAPPDATA "Programs\nodejs\node.exe")
  )
  foreach ($exe in ($candidates | Select-Object -Unique)) {
    if (-not $exe -or -not (Test-Path $exe)) { continue }
    try {
      $res = Invoke-NativeCapture $exe @("-v")
      $verText = ($res.Lines | Select-Object -First 1)
      if ($verText -and $verText.Trim() -match "^v(\d+)\.") {
        $major = [int]$Matches[1]
        return @{ Path = $exe; Version = $verText.Trim(); Major = $major }
      }
    } catch {}
  }
  return $null
}

function Install-Node {
  Write-Warn "未检测到 Node.js 18+，正在自动下载安装 Node.js LTS..."
  if (Test-WingetAvailable) {
    Write-Info "尝试通过 winget 安装 OpenJS.NodeJS.LTS..."
    $null = Invoke-NativePassthrough "winget" @("install", "--id", "OpenJS.NodeJS.LTS", "--exact", "--source", "winget", "--accept-package-agreements", "--accept-source-agreements")
    $found = Find-Node
    if ($found -and $found.Major -ge 18) { return $found }
    Write-Warn "winget 安装未生效，切换为官方安装包直链下载..."
  }

  $index = Invoke-RestMethod -Uri "https://nodejs.org/dist/index.json" -UseBasicParsing -TimeoutSec 30
  $lts = $index | Where-Object { $_.lts -ne $false } | Select-Object -First 1
  if (-not $lts) { throw "无法获取 Node.js LTS 版本列表，请手动安装：https://nodejs.org/" }
  $arch = if ($env:PROCESSOR_ARCHITECTURE -match "ARM64") { "arm64" } else { "x64" }
  $msiName = "node-$($lts.version)-$arch.msi"
  $msiUrl = "https://nodejs.org/dist/$($lts.version)/$msiName"
  $msiPath = Join-Path $env:TEMP $msiName

  try {
    Write-Info "正在下载 $msiUrl ..."
    $prevProgress = $ProgressPreference
    $ProgressPreference = "SilentlyContinue"
    try {
      Invoke-WebRequest -Uri $msiUrl -OutFile $msiPath -UseBasicParsing
    } finally {
      $ProgressPreference = $prevProgress
    }
    Write-Info "正在运行 Node.js 安装程序（如弹出 UAC 提示请点“是”）..."
    $proc = Start-Process -FilePath "msiexec.exe" -ArgumentList "/i `"$msiPath`" /passive /norestart" -Wait -PassThru
    if ($proc.ExitCode -ne 0 -and $proc.ExitCode -ne 3010) {
      throw "Node.js MSI 安装退出码异常：$($proc.ExitCode)"
    }
  } finally {
    Remove-Item $msiPath -Force -ErrorAction SilentlyContinue
  }

  $found = Find-Node
  if (-not $found -or $found.Major -lt 18) {
    throw "Node.js 安装完成后仍无法定位 node.exe，请重新打开终端或手动安装：https://nodejs.org/"
  }
  return $found
}

function Find-Ffmpeg {
  Refresh-SessionPath
  $candidates = @()
  if ($env:FFMPEG_PATH) { $candidates += $env:FFMPEG_PATH }
  $cmd = Get-Command ffmpeg -ErrorAction SilentlyContinue
  if ($cmd -and $cmd.Source) { $candidates += $cmd.Source }
  $candidates += @(
    (Join-Path $LocalFfmpegBin "ffmpeg.exe"),
    (Join-Path $env:LOCALAPPDATA "Microsoft\WinGet\Links\ffmpeg.exe")
  )
  $wingetPkgs = Join-Path $env:LOCALAPPDATA "Microsoft\WinGet\Packages"
  if (Test-Path $wingetPkgs) {
    $pkgMatches = Get-ChildItem -Path $wingetPkgs -Filter "ffmpeg.exe" -Recurse -ErrorAction SilentlyContinue | Select-Object -ExpandProperty FullName
    if ($pkgMatches) { $candidates += $pkgMatches }
  }

  foreach ($exe in ($candidates | Select-Object -Unique)) {
    if (-not $exe -or -not (Test-Path $exe)) { continue }
    try {
      $res = Invoke-NativeCapture $exe @("-version")
      $line = ($res.Lines | Select-Object -First 1)
      if ($res.ExitCode -eq 0 -and $line) {
        return @{ Path = $exe; Version = $line.Trim() }
      }
    } catch {}
  }
  return $null
}

function Install-Ffmpeg {
  Write-Warn "未检测到 FFmpeg，正在自动下载安装 FFmpeg..."
  if (Test-WingetAvailable) {
    Write-Info "尝试通过 winget 安装 Gyan.FFmpeg..."
    $null = Invoke-NativePassthrough "winget" @("install", "--id", "Gyan.FFmpeg", "--exact", "--source", "winget", "--accept-package-agreements", "--accept-source-agreements")
    $found = Find-Ffmpeg
    if ($found) {
      Add-UserPathEntry (Split-Path $found.Path -Parent)
      return $found
    }
    Write-Warn "winget 安装未生效，切换为官方 FFmpeg Essentials 压缩包下载..."
  }

  $zipUrl = "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip"
  $zipPath = Join-Path $env:TEMP "orca-acrylic-ffmpeg.zip"
  $extractDir = Join-Path $env:TEMP ("orca-acrylic-ffmpeg-" + [Guid]::NewGuid().ToString("N"))

  try {
    Write-Info "正在下载 $zipUrl ..."
    $prevProgress = $ProgressPreference
    $ProgressPreference = "SilentlyContinue"
    try {
      Invoke-WebRequest -Uri $zipUrl -OutFile $zipPath -UseBasicParsing
    } finally {
      $ProgressPreference = $prevProgress
    }
    Write-Info "正在解压 FFmpeg 到 $LocalFfmpegBin ..."
    Expand-Archive -Path $zipPath -DestinationPath $extractDir -Force
    $ffmpegExe = Get-ChildItem -Path $extractDir -Filter "ffmpeg.exe" -Recurse | Select-Object -First 1
    if (-not $ffmpegExe) { throw "下载的 FFmpeg 压缩包中未找到 ffmpeg.exe。" }
    $sourceBin = Split-Path $ffmpegExe.FullName -Parent
    New-Item -ItemType Directory -Path $LocalFfmpegBin -Force | Out-Null
    Copy-Item -Path (Join-Path $sourceBin "*") -Destination $LocalFfmpegBin -Force
    Add-UserPathEntry $LocalFfmpegBin
  } finally {
    Remove-Item $zipPath -Force -ErrorAction SilentlyContinue
    Remove-Item $extractDir -Recurse -Force -ErrorAction SilentlyContinue
  }

  $found = Find-Ffmpeg
  if (-not $found) {
    throw "FFmpeg 安装完成后仍无法运行，请手动安装并将其加入系统 PATH。"
  }
  return $found
}

function Find-OrcaCli {
  Refresh-SessionPath
  $candidates = @()
  if ($env:ORCA_CLI_COMMAND) { $candidates += $env:ORCA_CLI_COMMAND }
  $cmd = Get-Command orca -ErrorAction SilentlyContinue
  if ($cmd -and $cmd.Source) { $candidates += $cmd.Source }
  if ($env:ORCA_RESOURCES_DIR) {
    $candidates += (Join-Path $env:ORCA_RESOURCES_DIR "bin\orca.exe")
  }
  $candidates += (Join-Path $env:LOCALAPPDATA "Programs\orca\resources\bin\orca.exe")

  foreach ($exe in ($candidates | Select-Object -Unique)) {
    if ($exe -and (Test-Path $exe)) { return $exe }
  }
  return $null
}

function Invoke-OrcaPluginLoad($OrcaCli, $PluginDir, $Label) {
  Write-Info "正在加载插件：$Label ($PluginDir)"
  $res = Invoke-NativeCapture $OrcaCli @("plugin", "dev", "load", $PluginDir, "--environment", "local", "--json")
  $code = $res.ExitCode
  $text = $res.Text

  if ($code -eq 0) {
    Write-Ok "$Label 加载成功。"
    return
  }

  if ($code -eq 3) {
    $fingerprint = $null
    try {
      $parsed = $text | ConvertFrom-Json
      foreach ($candidate in @(
        $parsed.fingerprint,
        $parsed.result.fingerprint,
        $parsed.error.fingerprint,
        $parsed.error.details.fingerprint,
        $parsed.approval.fingerprint
      )) {
        if ($candidate) { $fingerprint = [string]$candidate; break }
      }
    } catch {}
    if (-not $fingerprint -and $text -match "--approve\s+([A-Za-z0-9:_-]+)") {
      $fingerprint = $Matches[1]
    }

    Write-Warn "$Label 为受信任代码插件，首次加载需要你确认授权。"
    if ($fingerprint) {
      Write-Info "授权指纹：$fingerprint"
      $answer = Read-Host "是否批准 $Label 的插件权限并继续？[Y/n]"
      if ($answer -and $answer -notmatch "^[Yy]") {
        throw "已取消对 $Label 的授权，部署中止。"
      }
      $res2 = Invoke-NativeCapture $OrcaCli @("plugin", "dev", "load", $PluginDir, "--environment", "local", "--approve", $fingerprint, "--json")
      if ($res2.ExitCode -ne 0) {
        throw "授权加载 $Label 失败：`n$($res2.Text)"
      }
      Write-Ok "$Label 已授权并加载成功。"
      return
    }
    throw "$Label 需要手动确认授权，请根据以下提示执行命令：`n$text"
  }

  throw "加载 $Label 失败（退出码 $code）。请确认 Orca 桌面端已启动后再重试。`n详情：$text"
}

Write-Banner

$totalSteps = if ($Restore) { 2 } else { 5 }

Write-Step 1 $totalSteps "检测 Node.js 环境"
$node = Find-Node
if ($node -and $node.Major -ge 18) {
  Write-Ok "已安装 Node.js $($node.Version) ($($node.Path))"
} elseif ($CheckOnly) {
  Write-Warn "未检测到 Node.js 18+（正式运行时将自动下载安装）"
} else {
  if ($node) { Write-Warn "检测到旧版 Node.js $($node.Version)，需要 18+。" }
  $node = Install-Node
  Write-Ok "Node.js 安装完成：$($node.Version) ($($node.Path))"
}

if ($Restore) {
  Write-Step 2 $totalSteps "还原 Orca 客户端补丁"
  $exitCode = Invoke-NativePassthrough $node.Path @((Join-Path $RootDir "client-patch\patch-orca.mjs"), "--restore")
  if ($exitCode -ne 0) { throw "还原客户端补丁失败。" }
  Write-Ok "已还原 Orca 原始客户端文件，请重启 Orca。"
  exit 0
}

Write-Step 2 $totalSteps "检测 FFmpeg 环境"
$ffmpeg = Find-Ffmpeg
if ($ffmpeg) {
  Write-Ok "已安装 FFmpeg ($($ffmpeg.Path))"
} elseif ($CheckOnly) {
  Write-Warn "未检测到 FFmpeg（正式运行时将自动下载安装）"
} else {
  $ffmpeg = Install-Ffmpeg
  Write-Ok "FFmpeg 安装完成：$($ffmpeg.Path)"
}

Write-Step 3 $totalSteps "检测 Orca 客户端"
$orcaCli = Find-OrcaCli
if ($orcaCli) {
  Write-Ok "已定位 Orca CLI：$orcaCli"
} elseif ($CheckOnly) {
  Write-Warn "未找到 Orca CLI（请确认已安装 Orca 桌面端，或设置 ORCA_RESOURCES_DIR / ORCA_CLI_COMMAND）"
} else {
  throw "未找到 Orca 客户端。请先安装 Orca 桌面端；若安装在非默认路径，请设置环境变量 ORCA_RESOURCES_DIR 或 ORCA_CLI_COMMAND。"
}

if ($CheckOnly) {
  Write-Host ""
  Write-Ok "环境预检完成（CheckOnly 模式未修改任何文件或插件）。"
  exit 0
}

Write-Step 4 $totalSteps "向 Orca 加载 Orca Acrylic 插件"
Invoke-OrcaPluginLoad -OrcaCli $orcaCli -PluginDir (Join-Path $RootDir "background") -Label "Orca Acrylic Background"
Invoke-OrcaPluginLoad -OrcaCli $orcaCli -PluginDir (Join-Path $RootDir "studio") -Label "Orca Acrylic Studio"

Write-Step 5 $totalSteps "应用 Orca 客户端亚克力补丁"
$patchExit = Invoke-NativePassthrough $node.Path @((Join-Path $RootDir "client-patch\patch-orca.mjs"), "--apply")
if ($patchExit -ne 0) { throw "应用客户端补丁失败。" }
Write-Ok "客户端补丁安装完成。"

Write-Host ""
Write-Host "========================================" -ForegroundColor Green
Write-Host "           部署完成！接下来请：          " -ForegroundColor Green
Write-Host "========================================" -ForegroundColor Green
Write-Host "1. 重启或重载一次 Orca 窗口使补丁与新环境变量生效。"
Write-Host "2. 打开 Settings -> Appearance，选择 Orca Acrylic Dark 或 Orca Acrylic Light。"
Write-Host "3. 打开 Settings -> Terminal，将 Background Opacity 调到 100% 以下。"
Write-Host "4. 在右侧栏打开 Orca Acrylic 面板，导入本地图片/视频并调节亚克力材质。"
Write-Host ""
Write-Host "提示：如需还原补丁，运行 install.bat -Restore 或 node client-patch\patch-orca.mjs --restore。" -ForegroundColor Gray
