<div align="center">
  <img src="../docs/public/assets/icon.webp" alt="Track Studio 图标" width="88">
  <h1>Track Studio</h1>
  <p>整理真实音频文件，在一处完成试听、分析与演出准备。</p>
  <p><a href="../README.md">English</a> · <a href="./README_CN.md">简体中文</a></p>
  <p><a href="https://github.com/coderDJing/Track-Studio/releases/latest">下载</a> · <a href="https://coderdjing.github.io/Track-Studio/">官网</a> · <a href="https://coderdjing.github.io/Track-Studio/features">完整功能</a></p>
</div>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="../docs/public/assets/softwareScreenshot_cn_light.webp">
    <img src="../docs/public/assets/softwareScreenshot_cn.webp" alt="Track Studio 主界面，展示 128 BPM 双轨 Beat Sync 试听、外侧段落条与下方 Dance Selections 曲目列表" width="960">
  </picture>
  <br>
  <sub>主工作区：双轨 Beat Sync 试听、外侧段落条与 Hot Cue，下方为带波形预览、我的标签与分析锁的真实曲库列表。</sub>
</p>

Track Studio 帮 DJ 和收藏者整理磁盘上的音频文件，离开应用后目录依然清楚、可用。准备演出时，可以先选好必放曲，用智能搭桥找过渡，再上双轨试听接法。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="../docs/public/assets/mixtapeScreenshot_cn_light.webp">
    <img src="../docs/public/assets/mixtapeScreenshot_cn.webp" alt="Mixtape Studio 窗口，展示双主轨 16 小节交接、采样轨、展开的全局速度线与下方交接面板" width="960">
  </picture>
  <br>
  <sub>Mixtape Studio：双主轨 16 小节音量与低频交换曲线、采样轨上的内置转场音效、全局 BPM 速度线与下方交接面板。演示曲目作者 <a href="https://incompetech.com/">Kevin MacLeod</a>（<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>）。</sub>
</p>

## 下载

获取最新的 [Windows 与 macOS 安装包](https://github.com/coderDJing/Track-Studio/releases/latest)，或访问[官网](https://coderdjing.github.io/Track-Studio/)。

- **Windows 10** 或更高版本（x64）。安装包会原地覆盖旧版本。
- **macOS 12** 或更高版本。应用已使用 Developer ID 证书签名并通过 Apple 公证。Intel Mac 支持计划持续至 2027 年夏季。
- 暂无 Linux 正式版。

macOS 从 1.2.8 起支持应用内原地更新：检查更新、下载，应用会自动安装新版本并重启。从 1.2.7 及更早版本升级需要手动替换一次（退出旧版，把 Track Studio 拖进「应用程序」并选择「替换」），之后都在应用内完成更新。大体积组件（统一分析运行时、Stem 模型 `htdemucs` 与可选 `htdemucs_ft`、rekordbox 支持组件）均改为按需下载，安装包不再塞进这些组件。

正在使用 FRKB？Track Studio 沿用同一套安装、设置和音乐库。

## 可以做什么

- 用筛选库和精选库**整理真实文件**，用暂存箱跨库收歌，用「我的标签」分组标记。智能歌单支持「且/或」规则组、取反和相对日期，名称旁显示匹配曲目数。可移动或合并音乐库。即使原歌单已改名或移动，也可从回收站恢复文件，或另选目标歌单。
- **编排 SET** 时，可以粘贴歌单文本匹配本地曲目，也可以用 rekordbox U 盘歌单新建 SET 或追加到已有 SET。自动排歌前可锁定开场曲、压轴曲或整组曲目。选中必放曲，用[智能搭桥](https://coderdjing.github.io/Track-Studio/features#set-bridge)从当前 SET 或精选库找过桥曲。
- 同一首歌在 SET 里出现两次，也能**分别编辑 Cue 和 Loop**。加入时可逐首选择是否继承 Hot Cue、Memory Cue 和 Loop。可反查曲目所属的 SET，给 SET 去重时保留曲库原文件。
- **演出前检查**会逐首完整解码，提前找出缺失或损坏的音频。可导出 `.frkbset` 离线包，或导出带曲序编号和 M3U8 歌单的文件夹。
- **分析 BPM、调性、能量与段落**时，变速曲目可试用 Dynamic（实验）全曲拍网。同步或导出前，核对标有「建议复听」的拍点，再锁定分析结果。批量分析可选「流畅优先」或「性能优先」。
- 按音频内容**识别重复曲目**，用音质检测排查疑似假无损或假高码率文件。在曲库体检中比对并合并重复曲目的 Cue、归并流派写法、预览封面。通过 AcoustID、MusicBrainz、Discogs 或文件名补齐标签与封面。
- 用**修复 BPM 漂移**将本地曲目校正到指定的稳定 BPM。可生成新版本，或在检查通过后覆盖原曲。
- 扫码登录**网易云音乐与 QQ 音乐**，浏览「我喜欢的音乐」、自建与收藏歌单及专辑。支持在线试听、按音质下载（网易云最高母带，QQ 音乐支持最高可用 / FLAC / MP3 320k / 128k）、管理歌单与已下载文件，并复制到筛选库、精选库、SET 或 Mixtape，导入前可比对指纹跳过重复曲目。
- 在 macOS 上浏览和试听 **iCloud Drive** 中的音频文件，在云端与本地曲库间复制曲目，并可移除本地下载释放空间。
- 用 **Camelot 调性轮**筛歌或仅看与当前 Master 轨兼容的调性。在双轨模式用「找下一首」结合概览波形试听推荐曲目。歌单可独立保存排序、列布局与筛选，并查看已选曲目的总时长。
- 对照带外侧段落条的 RGB 波形**双轨试听**（默认开启 Beat Sync、`-6 LUFS` R128 自动增益、`±12` 半音移调试听），将混音录为 WAV，并直接编辑单曲音频（支持保存移调结果及整体平移所有 Cue 与 Loop）。
- **接入 DJ 曲库与 U 盘**，支持 rekordbox 本机与 U 盘、Engine DJ 本机与 U 盘、Serato 和 Traktor。点击文件夹名称即可浏览所有下级歌单里的曲目。在 rekordbox U 盘上支持 Device Library 与 OneLibrary 双库合并同步与冲突对照、查看导入 `PIONEER REC` 录音及跟随 U 盘波形配色。rekordbox 与 Engine DJ U 盘均支持将重新分析结果保存在 `.frkb/analysis/` 并写回拍格/BPM、调性与备注标签块。支持查看演出历史并从 U 盘直接导入到 SET。
- **跨设备同步**支持精选库与 SET 库双向云同步（涵盖目录树、音频、分析、按槽位合并的 Hot Cue、排歌块与分析锁），以及指纹与精选表演者同步。
- 在 **Mixtape Studio** 的 2 条主轨（Deck A/B）加最多 10 条采样轨和 1 条输入/口播轨上编排混音，提供时间线、曲目表与封面轮播三种视图。内置 Harmonize 智能排歌、19 套转场预设、冲突/空隙检测与导出前体检、53 种 DJ 效果器、立体声 VST3 插件机架（Windows 与 macOS）、母带响度目标（`−7.5` 至 `−16 LUFS`）与内置转场音效。支持导出 WAV、FLAC、MP3、1080p MP4 视频、按曲切分无缝单曲、Deck/4-Stem 分轨总线、`.frkbmix` 便携工程包，以及 Ableton Live `.als`、Rekordbox XML、Engine DJ、Traktor NML、VirtualDJ XML、Serato Crate、M3U8、CUE、CSV 与章节文本。也可在单曲 Stem 工作台用 Demucs 分离 4 轨（人声/鼓组/贝斯/其他伴奏）并导出 WAV。

更多操作示例、界面截图和支持格式见[完整功能指南](https://coderdjing.github.io/Track-Studio/features)。

## 开发

macOS 首次构建前，请先执行 `brew install ffmpeg`。环境要求与常见问题见 [macOS 本地构建指南](../docs/development/macos-local-build.md)。

```bash
pnpm install
pnpm run dev
pnpm run build:win # Windows
pnpm run build:mac # macOS
```

如需单独准备 Rust 原生模块，在仓库根目录运行以下命令。脚本会检查原生依赖，按需编译发布版模块。

```bash
pnpm run rust-package:ensure:package
```

## 项目与贡献

Track Studio 来自 DJ 的日常整理需求：快速筛歌、听歌、移动真实文件，并让音乐库离开应用后也能使用。欢迎提交 issue、功能建议和 pull request。

- [计划开发的功能](../backlog.md)
- [云同步后端 FRKB-API](https://github.com/coderDJing/FRKB-API)
- CoderDJing 编写的项目代码使用 [PolyForm Noncommercial License 1.0.0](../LICENSE)，仅允许非商业用途。打包应用包含 GPL/LGPL 第三方组件，详见[第三方组件声明](../THIRD_PARTY_NOTICES.md)。

## 赞助名单

感谢以下赞助者对 Track Studio 的支持：

- DJ VISC
