# Orca Acrylic

为 Windows 版 [Orca](https://github.com/stablyai/orca) 提供本地图片/视频背景导入，以及左侧栏、右侧栏、聊天区背景与聊天输入框的分区域亚克力（毛玻璃）透明模糊材质调节。

## 功能特性

- **本地背景导入**：支持导入本地图片（`.jpg` / `.jpeg` / `.png` / `.webp` / `.gif` / `.avif` / `.bmp`）与视频（`.mp4` / `.webm` / `.mov` / `.mkv` / `.avi` / `.m4v` / `.ogv`），使用 Orca 原生背景接口显示。
- **自动转码适配**：本地媒体通过 FFmpeg 自动转换为符合 Orca 限制的格式并缓存于本机（视频静音循环、最长 59 秒、720p H.264、≤ 8 MB；封面 720p JPEG、≤ 2 MB）。
- **分区域亚克力毛玻璃**：在右侧 **Orca Acrylic** 面板中可独立调节以下 4 个区域的 **底色不透明度（0%–100%）** 与 **模糊强度（0–40 px）**，点击即可实时生效：
  - 左侧栏（含侧边导航栏与标题栏左侧区域）
  - 右侧栏（含侧边活动栏）
  - 聊天区背景（模糊设为 `0 px` 时自动回退为 `backdrop-filter: none`，保持背景图清晰）
  - 聊天输入框
- **安全客户端补丁**：将 Orca 原生聊天背景不透明度下限由 `80%` 放宽至 `50%`，并注入亚克力样式；补丁全程校验 ASAR 完整性哈希与精确字节长度，并按版本号自动备份原文件。

## 环境要求

- Windows 版 Orca Desktop（`1.4.x`）
- Node.js（18+）与 FFmpeg：**使用 `install.bat` 一键部署时会自动检测，缺失时将自动下载安装**（优先通过 `winget`，不可用时自动回退官方直链安装包 / 压缩包）

## 快速开始

### 方式一：一键部署（推荐）

1. 从 [Releases](https://github.com/xxhhdss/orca-acrylic/releases) 下载 `orca-acrylic-*.zip` 并解压（或 `git clone` 本仓库），确保 **Orca 桌面端已打开**。
2. 双击运行根目录的 **`install.bat`**：
   - 自动检测 **Node.js 18+** 与 **FFmpeg**，未安装时自动下载安装并配置 `PATH`；
   - 自动向 Orca 加载 `background` 与 `studio` 两个插件（首次加载受信任代码插件时会提示确认授权）；
   - 自动应用 Orca 客户端亚克力补丁并备份原文件。
3. **重启或重载 Orca 窗口**，完成以下一次性设置即可使用：
   - 打开 **Settings → Appearance**，选择 **Orca Acrylic Dark** 或 **Orca Acrylic Light**。
   - 打开 **Settings → Terminal**，将 **Background Opacity** 调到 `100%` 以下。
   - 在右侧工具栏打开 **Orca Acrylic** 面板，点击 **导入本地文件** 添加背景图/视频。
   - 展开面板中的 **亚克力材质**，按需调整各区域的底色不透明度与模糊强度，点击 **应用亚克力效果** 即时生效。

### 方式二：手动命令行部署

如果你已安装 Node.js（18+）与 FFmpeg，也可手动执行：

```powershell
git clone https://github.com/xxhhdss/orca-acrylic.git
cd orca-acrylic
orca plugin dev load ".\background" --json
orca plugin dev load ".\studio" --json
node .\client-patch\patch-orca.mjs --apply
```

## 客户端补丁管理

补丁脚本位于 `client-patch/patch-orca.mjs`，会自动在 `client-patch/backups/<版本号>` 保存原文件备份，仅修改渲染端两个文件：

- 自动定位包含原生聊天透明度下限规则的样式表（如 `assets/App-*.css` 或旧版 `assets/native-chat-appearance-style-*.css`），将聊天背景不透明度下限从 `.8` 调整为 `.5`。
- `index.html`：保持原始字节大小不变，注入亚克力表面样式表（`client-patch/acrylic-surfaces.css`）与动态配置加载脚本（`client-patch/acrylic-runtime.js`）。

```powershell
# 检查补丁状态（不修改文件）
node .\client-patch\patch-orca.mjs --check

# 安装或重新应用补丁（重启/重载 Orca 后生效）
node .\client-patch\patch-orca.mjs --apply

# 还原为原始 Orca 客户端文件
node .\client-patch\patch-orca.mjs --restore
```

> 若 Orca 推送了新版本更新，安装包会还原客户端文件。重新运行 `node .\client-patch\patch-orca.mjs --apply` 并重启 Orca 即可恢复效果。若 Orca 安装在非默认路径，可通过环境变量 `ORCA_RESOURCES_DIR` 指定 `resources` 目录路径。

## 目录结构

```text
orca-acrylic/
├── install.bat                 # Windows 一键部署入口（自动检测/安装 Node.js 与 FFmpeg 并部署）
├── scripts/
│   └── install.ps1             # 一键部署主脚本（支持 -CheckOnly / -Restore）
├── background/                 # Orca 数据插件（提供 Light / Dark 背景主题与亚克力 CSS 变量）
│   ├── orca-plugin.json
│   ├── acrylic-settings.css
│   └── themes/
│       ├── dark.json
│       └── light.json
├── studio/                     # Orca 受信任 Worker 插件（右侧管理面板与本地媒体转码）
│   ├── orca-plugin.json
│   └── src/
│       ├── worker.mjs
│       ├── library.mjs
│       ├── background.mjs
│       ├── panel.html
│       ├── panel.js
│       └── panel.css
└── client-patch/               # Orca 1.4.x 客户端补丁与亚克力样式注入
    ├── patch-orca.mjs
    ├── acrylic-surfaces.css
    └── acrylic-runtime.js
```

## 说明

- 本地导入的媒体缓存保存在 `%LOCALAPPDATA%\OrcaAcrylic`，选中状态保存在插件自身存储中。
- Orca 原生主题背景规范可参考 [Orca Plugin Themes 文档](https://github.com/stablyai/orca/blob/main/docs/reference/plugin-themes.md#background-image)。
