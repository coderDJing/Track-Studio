<div align="center">
  <img src="../docs/public/assets/icon.webp" alt="Track Studio 图标" width="88">
  <h1>Track Studio</h1>
  <p>整理真实音频文件，在一处完成试听、分析与演出准备。</p>
  <p><a href="../README.md">English</a> · <a href="./README_CN.md">简体中文</a></p>
  <p><a href="https://github.com/coderDJing/Track-Studio/releases/latest">下载</a> · <a href="https://coderDJing.github.io/Track-Studio/">官网</a> · <a href="../docs/features.md">完整功能</a></p>
</div>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="../docs/public/assets/softwareScreenshot_cn_light.webp">
    <img src="../docs/public/assets/softwareScreenshot_cn.webp" alt="Track Studio 主界面" width="960">
  </picture>
</p>

Track Studio 面向需要整理大量音乐的 DJ 和收藏者。曲库与歌单的整理结果会对应到磁盘上的真实音频文件，离开应用后目录依然清楚、可用。

## 下载

获取最新的 [Windows 与 macOS 安装包](https://github.com/coderDJing/Track-Studio/releases/latest)，或访问[官网](https://coderDJing.github.io/Track-Studio/)。

- **Windows：**10 或更高版本（x64）。安装包会原地覆盖旧版本。
- **macOS：**12 或更高版本，已使用 Developer ID 证书签名并通过 Apple 公证。Intel Mac 支持计划持续至 2027 年夏季。
- 暂无 Linux 正式版。

macOS 从 1.2.8 起支持应用内原地更新：检查更新、下载，应用会自动安装新版本并重启。从 1.2.7 及更早版本升级需要手动替换一次（退出旧版，把 Track Studio 拖进「应用程序」并选择「替换」），之后都在应用内完成更新。基础 Stem 模型与 rekordbox 环境改为按需下载，安装包不再塞进这些大体积组件。

正在使用 FRKB？Track Studio 沿用同一套安装、设置和音乐库。

## 可以做什么

- **整理真实文件：**建立筛选库、精选库和 SET 歌单，移动或合并音乐库，并从回收站恢复误删曲目。
- **查重与分析：**按音频内容识别重复曲目，分析 BPM、调性、能量和段落，补齐标签与封面。
- **接入网易云曲库：**在应用内扫码登录，浏览「我喜欢的音乐」、自建歌单、收藏歌单与专辑；可按无损或母带音质下载到本地，或复制到筛选库、精选库、SET 和 Mixtape，导入前比对指纹跳过重复曲目。
- 在 macOS 上**浏览和试听 iCloud Drive 中的音频文件**，也可在 iCloud Drive 与本地曲库之间复制曲目。
- **按调性选曲：**用 Camelot 调性轮筛歌，或仅查看与当前 Master 轨兼容的调性；歌单可独立保存排序、列布局与筛选，并查看已选曲目的总时长。
- **修复 BPM 漂移：**分析选中的本地曲目，将漂移音频校正到指定的稳定 BPM；可生成新版本，或在检查通过后覆盖原曲。
- **试听与编辑：**浏览 RGB 波形、双轨并排试听、录制混音，并直接编辑单曲音频。
- **接入 DJ 曲库：**浏览 Rekordbox 本机库与 U 盘曲库、Serato Crate 和 Traktor 曲库，并在支持的 Rekordbox U 盘上编辑歌单、Cue 与节拍网格。
- **同步收藏：**跨设备同步精选库的文件夹、歌单和音频，以及指纹和精选表演者数据。
- 在支持 2 轨和 4 轨切换的 **Mixtape 时间线**上编排过渡，生成可编辑的章节时间戳，并准备或导出单曲 Stem。

工作流程、支持格式和完整能力清单见[详细功能说明](../docs/features.md)。

## 开发

```bash
pnpm install
pnpm run dev
pnpm run build:win # Windows
pnpm run build:mac # macOS
```

单独编译 Rust 原生模块：

```bash
pnpm add -g @napi-rs/cli
cd rust_package
napi build --platform --release
```

## 项目与贡献

Track Studio 来自 DJ 的日常整理需求：快速筛歌、听歌、移动真实文件，并让音乐库离开应用后也能使用。欢迎提交 issue、功能建议和 pull request。

- [计划开发的功能](../backlog.md)
- [云同步后端 FRKB-API](https://github.com/coderDJing/FRKB-API)
- **许可证：**CoderDJing 编写的项目代码使用 [PolyForm Noncommercial License 1.0.0](../LICENSE)，仅允许非商业用途。打包应用包含 GPL/LGPL 第三方组件，详见[第三方组件声明](../THIRD_PARTY_NOTICES.md)。

## 赞助名单

感谢以下赞助者对 Track Studio 的支持：

- DJ VISC
