# Orca Acrylic

为 Windows 版 [Orca](https://github.com/stablyai/orca) 提供本地图片/视频背景导入，以及左侧栏、右侧栏、聊天区背景、聊天输入框与聊天消息框（输入与 AI 输出）的分区域亚克力（毛玻璃）透明度、模糊度与颜色深度调节。

## 功能特性

- **本地背景导入（支持一次多选）**：支持导入本地图片（`.jpg` / `.jpeg` / `.png` / `.webp` / `.gif` / `.avif` / `.bmp`）与视频（`.mp4` / `.webm` / `.mov` / `.mkv` / `.avi` / `.m4v` / `.ogv`），支持在文件选择框一次多选批量导入，使用 Orca 原生背景接口显示。
- **按当前聊天单独应用背景（分屏独立设置）**：导入本地文件或点击 **应用到当前聊天** 时，仅对当前选中的聊天窗口生效（即使尚未设置全局默认背景也不会把该图设为其他聊天的默认底图；支持独立显色强度与视频背景，并自动持久化记忆），分屏中的其他聊天窗口保持原背景不变；点击 **应用到全部** 才会设为全局统一默认背景并清除各聊天单独覆盖。
- **每个聊天界面随机背景（2D 分屏无缝延展）**：开启面板中的 **每个聊天随机背景** 后，每个独立聊天界面会从本地背景库中以洗牌轮换方式随机分配不同背景图（不连续重复），支持随时点击 **重新随机** 立即刷新；在单开、左右分屏、T 型/上下嵌套及四宫格等任意 2D 分屏布局下，各贴边聊天的背景都会向相邻的左侧栏/右侧栏无缝延展，上下交界处自动柔化过渡，完整叠加各区域亚克力毛玻璃效果。
- **文字清晰度可调增强（不改背景与透明度）**：在面板中展开 **文字清晰度**，提供一键 **推荐清晰预设** / **恢复默认**，并支持独立调节：
  - **文字对比度增强（0%–100%）**：压实主文字色与次要灰字，取消聊天区默认混灰，自动适配浅色/深色主题；
  - **文字柔光光晕（0%–100%）** 与 **文字极细描边（0–2 px）**：自动浅色白晕 / 深色黑晕，自动避开深底反色按钮与终端；
  - **小图标柔光增强**：为透明背景上的 SVG 小图标叠加轻柔阴影；
  - **行内代码彩色文字（去白底）**：去除聊天正文内联代码（`` `code` ``）的不透明白底块，支持多彩渐变、玫红/紫罗兰/钴蓝/青绿/琥珀橙或自定义颜色，并保留代码块原生高亮；
  - **正文字重（400–600）**、**界面与聊天字体**（含常用高识别度中文字体预设与自定义字体输入，保留等宽代码字体）、**字号微调（-1 ~ +3 px）** 与 **字距微调（0 ~ 0.06 em）**。
- **自动转码适配**：本地媒体通过 FFmpeg 自动转换为符合 Orca 限制的格式并缓存于本机（视频静音循环、最长 59 秒、720p H.264、≤ 8 MB；封面 720p JPEG、≤ 2 MB）。
- **分区域亚克力毛玻璃与颜色深度**：在右侧 **Orca Acrylic** 面板的 **亚克力材质** 中支持全局与分区域独立调节 **底色不透明度（0%–100%）**、**模糊强度（0–40 px）**、**颜色深度（-100 更深 ~ +100 更浅）** 与 **自定义玻璃底色**（内置黑曜、深海、暖炭、暮紫、极地、冷雾等快捷色块与取色器），点击即可实时生效：
  - 左侧栏（含侧边导航栏与标题栏左侧区域）
  - 右侧栏（含侧边活动栏）
  - 聊天区背景（含顶部与分屏标签栏，模糊设为 `0 px` 时自动回退为 `backdrop-filter: none`，保持背景图清晰）
  - 聊天输入框（含上方任务清单与排队消息托盘）
  - **聊天消息框（用户输入与 AI 输出）**：为 AI 输出消息加上与用户输入一致的圆角半透明边框卡片（支持独立开关、透明度、模糊强度、颜色深度与底色调节）
- **安全客户端补丁与更新后自动重打**：将 Orca 原生聊天背景不透明度下限由 `80%` 放宽至 `50%`，并注入亚克力样式；补丁全程校验 ASAR 完整性哈希与精确字节长度并按版本号自动备份。**每次 Orca 更新重启后，插件会在启动时自动检测并重新应用补丁**（无需额外后台进程），并在状态栏提示重载窗口生效。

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

> **自动补丁**：每次 Orca 推送新版本更新并重启后，`Orca Acrylic` 插件会在启动时自动检测原文件状态并重新备份、应用补丁，无需手动再跑命令行；补丁自动更新后状态栏与面板会提示 **重载或重启一次 Orca 窗口** 生效（正常状态下状态栏图标自动隐藏）。也可在命令面板运行 **Orca Acrylic: 检查并应用客户端补丁** 手动触发。若 Orca 安装在非默认路径，插件内会自动识别运行中 Orca 的资源目录，命令行模式可通过环境变量 `ORCA_RESOURCES_DIR` 指定 `resources` 目录。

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
