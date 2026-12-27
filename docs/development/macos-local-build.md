---
description: 在 Apple Silicon Mac 上启动 Track Studio 开发环境，准备静态 FFmpeg、Rust 原生模块、Electron 与音频分析运行时。
---

# macOS 本地开发环境与原生模块构建

本文覆盖 **macOS（Apple Silicon）从 clone 到 `pnpm run dev` 可用**的完整过程，
重点讲清楚「仓库里没有、但本地编译必须有」的那批二进制：静态 FFmpeg、Electron、
`rust_package` 原生模块、媒体工具与 Python 分析运行时。

本文只讲**本地开发**。打包、签名与公证见 [macOS 代码签名与 Apple 公证](./macos-code-signing.md)。

## 一、前置条件

| 依赖 | 说明 |
| --- | --- |
| macOS 14+ / Apple Silicon | Intel 机器需另装 x86_64 Homebrew（`/usr/local`），见「五、常见错误」第 2 条 |
| Xcode Command Line Tools | 提供 `clang`、`lipo`；`xcode-select --install` |
| Rust（rustup） | `cargo` 需在 `PATH` 中，`rust_package` 靠它编译 |
| Homebrew + `ffmpeg` | `brew install ffmpeg`，本机验证版本 8.1.2 |
| Node 22 + pnpm 9 | `package.json` 的 `packageManager` 为 `pnpm@9.15.9` |

`.npmrc` 已把 `electron_mirror` 指到 npmmirror，Electron 二进制不需要额外配镜像。

## 二、一条命令跑起来

```bash
pnpm install
pnpm run dev
```

`pnpm run dev` 会先运行 `scripts/run-frkb-dev.mjs`。脚本按以下顺序预检，任一步失败都会停止启动。

1. `ensure-icloud-native.mjs` 准备 iCloud 原生模块。
2. `ensure-vst-host.mjs` 准备 VST3 插件宿主。
3. `ensure-rust-package-native.mjs --mode dev` 检查 Rust 原生模块，必要时准备 FFmpeg 静态库并编译。
4. `ensure-bundled-media-tools.mjs --mode dev` 准备随包 ffmpeg 和 ffprobe。
5. `ensure-rekordbox-desktop-runtime.mjs` 准备 rekordbox 读写用的 Python 运行时。
6. `ensure-demucs-runtime.mjs --dev` 准备 Demucs 和 Beat This 分析运行时与模型。
7. `electron-builder install-app-deps` 为当前 Electron 版本准备原生依赖。

可单独运行预检，成功后直接退出，不打开应用窗口。

```bash
node scripts/run-frkb-dev.mjs --preflight-only
```

## 三、首次构建会自动准备什么

| 产物 | 本地位置 | 来源 | 入库 |
| --- | --- | --- | --- |
| Electron 二进制 | `node_modules/electron/dist/` | npmmirror | 否 |
| Rust 原生模块 | `rust_package/index.darwin-arm64.node` | `cargo build` | 否（`**/*.node`） |
| FFmpeg 静态库 + 头文件 | `rust_package/native/ffmpeg/darwin-arm64/{lib,include}` | `brew --prefix ffmpeg` | 否 |
| ffmpeg / ffprobe | `vendor/ffmpeg/darwin-arm64/` | 远程资产 | 否 |
| Rekordbox 运行时 | `vendor/rekordbox-desktop-runtime/darwin-arm64/python` | portable python + pyrekordbox | 否 |
| Demucs 运行时 | `vendor/demucs/darwin-arm64/{runtime,runtime-mps}` | portable python + torch + 模型 | 否 |

**这些目录全部被 `.gitignore` 忽略，不要用 `git add -f` 强行入库。**

## 四、FFmpeg 静态库为什么不入库

`rust_package/build.rs` 在 macOS 上是**静态链接** `libavcodec/libavformat/libavutil/libswresample`
（并额外从 `pkg-config --static`、`brew --prefix <formula>` 补齐 x264/x265/openssl 等传递依赖），
因此本地编译必须有一份架构匹配的 `.a` 与头文件。它们不入库的原因：

1. **体积**：arm64 四个 `.a` 约 20MB，universal 产物还要再叠一份 x86_64。
2. **许可**：静态库里含 GPL/LGPL 组件，`THIRD_PARTY_NOTICES.md` 按「仓库只留 wrapper 源码、
   二进制按需获取」处理。
3. **CI 本来就不依赖仓库**：`.github/workflows/release.yml` 的 macOS job 每次现场
   `brew install ffmpeg`，Intel 侧从 `ffmpeg-x64-dev` artifact 取，逻辑与本地脚本一致。

本地补这一步的是 `scripts/ensure-rust-package-native.mjs` 的 `ensureMacosFfmpegNativeDeps()`：
**只在需要 cargo 编译时**检查目录，缺失才从 `brew --prefix ffmpeg` 复制 `.a` 与四个头文件目录，
并用 `lipo -archs` 校验架构。已经就绪时它什么都不做，不会拖慢日常启动。

> 为什么不照 Windows 那样直接下载？Windows 的 BtbN shared build 有稳定的公开 API，
> macOS 没有等价的、可固定版本的静态构建分发源，所以统一以 Homebrew formula 为准，
> 这也让本地和 CI 拿到的是同一套库。

## 五、常见错误

**1. `fatal error: 'libavcodec/avcodec.h' file not found`**

没装 Homebrew ffmpeg，或 `rust_package/native/ffmpeg/darwin-arm64/` 被手动删过。执行：

```bash
brew install ffmpeg
node scripts/ensure-rust-package-native.mjs --mode dev
```

**2. `lipo -archs` 报架构不匹配**

Homebrew 装的是另一种架构的 ffmpeg（例如用 Rosetta 的 `/usr/local` 前缀给 arm64 机器装库）。
脚本会直接报错并打印期望/实际架构，换回本机架构的 Homebrew 后重跑即可。

**3. `brew upgrade ffmpeg` 之后链接报 `undefined symbol`**

头文件是旧版本、`.a` 是新版本造成的错位。强制刷新一次：

```bash
FRKB_FORCE_REFRESH_FFMPEG_DEV=1 node scripts/ensure-rust-package-native.mjs --mode dev
```

**4. 端口 5173 被占用**

```bash
FRKB_DEV_SERVER_PORT=5174 pnpm run dev
```

**5. demucs 预检在导入 librosa 时失败**

`librosa` 依赖的 numba 会往 `site-packages/**/__pycache__` 写缓存临时目录；
如果本机有文件删除保护/安全软件拦截批量删除，会表现为预检失败。
把 numba 缓存外置后重跑：

```bash
NUMBA_CACHE_DIR=/tmp/frkb-numba-cache pnpm run dev
```

## 六、提交前校验

```bash
npx vue-tsc --noEmit
pnpm run build
```

`pnpm run build` 会走 `ensure-rust-package-native.mjs --mode package`（release profile 编译），
首次执行比 dev 慢，但同样会自动复用上面准备好的 FFmpeg 静态库。
