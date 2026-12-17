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
    <img src="../docs/public/assets/softwareScreenshot_cn.webp" alt="Track Studio 主界面，展示 128 BPM 双轨 Beat Sync 试听、外侧段落条与下方 Dance Selections 曲目列表" width="960">
  </picture>
  <br>
  <sub>主工作区：双轨 Beat Sync 试听、外侧段落条与 Hot Cue，下方为带波形预览、我的标签与分析锁的真实曲库列表。</sub>
</p>

Track Studio 面向需要整理大量音乐的 DJ 和收藏者。曲库与歌单的整理结果会对应到磁盘上的真实音频文件，离开应用后目录依然清楚、可用。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="../docs/public/assets/mixtapeScreenshot_cn_light.webp">
    <img src="../docs/public/assets/mixtapeScreenshot_cn.webp" alt="Mixtape Studio 窗口，展示双主轨 16 小节交接、采样轨、展开的全局速度线与下方交接面板" width="960">
  </picture>
  <br>
  <sub>Mixtape Studio：双主轨 16 小节音量与低频交换曲线、采样轨上的内置转场音效、全局 BPM 速度线与下方交接面板。演示曲目作者 <a href="https://incompetech.com/">Kevin MacLeod</a>（<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>）。</sub>
</p>

## 下载

获取最新的 [Windows 与 macOS 安装包](https://github.com/coderDJing/Track-Studio/releases/latest)，或访问[官网](https://coderDJing.github.io/Track-Studio/)。

- **Windows：**10 或更高版本（x64）。安装包会原地覆盖旧版本。
- **macOS：**12 或更高版本，已使用 Developer ID 证书签名并通过 Apple 公证。Intel Mac 支持计划持续至 2027 年夏季。
- 暂无 Linux 正式版。

macOS 从 1.2.8 起支持应用内原地更新：检查更新、下载，应用会自动安装新版本并重启。从 1.2.7 及更早版本升级需要手动替换一次（退出旧版，把 Track Studio 拖进「应用程序」并选择「替换」），之后都在应用内完成更新。大体积组件（统一分析运行时、Stem 模型 `htdemucs` 与可选 `htdemucs_ft`、rekordbox 支持组件）均改为按需下载，安装包不再塞进这些组件。

正在使用 FRKB？Track Studio 沿用同一套安装、设置和音乐库。

## 可以做什么

- **整理真实文件：**建立筛选库、精选库和 SET 歌单；用全局**暂存箱**跨库暂存曲目；创建支持规则组「且/或」、取反和相对日期的**智能歌单**；用**我的标签**分组标记；移动或合并音乐库；从回收站恢复误删曲目（原歌单改名或移动后仍可找回，也可恢复到其他目标歌单）。
- **编排与核对 SET：**粘贴歌单文本匹配本地曲目并新建 SET，直接导入 rekordbox U 盘歌单，支持带锁定排歌块的自动排歌、全曲解码演出前检查、反查曲目所属 SET，以及导出 `.frkbset` 离线包或带序号与 M3U8 的文件夹。
- **查重、分析与补标签：**按音频内容识别重复曲目，分析 BPM、节拍网格、调性、心理声学能量和 DJ 段落，支持分析锁防误重算与单曲音质检测（排查疑似假无损/假高码率）；在曲库体检中比对合并重复曲目 Cue、归并流派写法并预览封面；通过 AcoustID、MusicBrainz、Discogs 或文件名补齐标签与封面。
- **修复 BPM 漂移：**分析选中的本地曲目，将漂移音频校正到指定的稳定 BPM；可生成新版本，或在检查通过后覆盖原曲。
- **接入网易云音乐与 QQ 音乐：**在应用内扫码登录，浏览「我喜欢的音乐」、自建与收藏歌单及专辑；支持在线试听、按音质下载（网易云最高母带，QQ 音乐支持最高可用 / FLAC / MP3 320k / 128k）、管理歌单与已下载文件，并复制到筛选库、精选库、SET 或 Mixtape，导入前可比对指纹跳过重复曲目。
- **浏览 iCloud Drive（仅 macOS）：**在侧栏浏览和试听 iCloud Drive 中的音频文件，在云端与本地曲库间复制曲目，并可移除本地下载释放空间。
- **按调性与匹配度选曲：**用 Camelot 调性轮筛歌或仅看与当前 Master 轨兼容的调性，在双轨模式用「找下一首」结合概览波形试听推荐曲目；歌单可独立保存排序、列布局与筛选，并查看已选曲目的总时长。
- **试听与编辑：**浏览带外侧段落条的 RGB 波形，双轨并排试听（默认开启 Beat Sync、`-6 LUFS` R128 自动增益、`±12` 半音移调试听），将混音录为 WAV，并直接编辑单曲音频（支持保存移调结果及整体平移所有 Cue 与 Loop）。
- **接入 DJ 曲库与 U 盘：**支持 Rekordbox 本机与 U 盘、Engine DJ 本机与 U 盘、Serato 和 Traktor。在 Rekordbox U 盘上支持 Device Library 与 OneLibrary 双库合并同步与冲突对照、查看导入 `PIONEER REC` 录音及跟随 U 盘波形配色；Rekordbox 与 Engine DJ U 盘均支持将重新分析结果保存在 `.frkb/analysis/` 并写回拍格/BPM、调性与备注标签块；支持查看演出历史并从 U 盘直接导入到 SET。
- **跨设备同步：**支持精选库与 SET 库双向云同步（涵盖目录树、音频、分析、按槽位合并的 Hot Cue、排歌块与分析锁），以及指纹与精选表演者同步。
- **Mixtape 混音与分轨：**在 2 条主轨（Deck A/B）加最多 10 条采样轨和 1 条输入/口播轨上编排混音，提供时间线、曲目表与封面轮播三种视图；内置 Harmonize 智能排歌、19 套转场预设、冲突/空隙检测与导出前体检、53 种 DJ 效果器、立体声 VST3 插件机架（Windows 与 macOS）、母带响度目标（`−7.5` 至 `−16 LUFS`）与内置转场音效。支持导出 WAV、FLAC、MP3、1080p MP4 视频、按曲切分无缝单曲、Deck/4-Stem 分轨总线、`.frkbmix` 便携工程包，以及 Ableton Live `.als`、Rekordbox XML、Engine DJ、Traktor NML、VirtualDJ XML、Serato Crate、M3U8、CUE、CSV 与章节文本；也可在单曲 Stem 工作台用 Demucs 分离 4 轨（人声/鼓组/贝斯/其他伴奏）并导出 WAV。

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
