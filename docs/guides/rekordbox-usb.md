---
description: 在 Windows 或 macOS 上用 Track Studio 读取 rekordbox 的 Device Library 和 OneLibrary U 盘歌单，把曲目、Hot Cue、Memory Cue 和 Loop 一起复制到本地库。
---

# 从 rekordbox U 盘导入歌单并保留 Cue

演出回来，想把 U 盘上的一套歌收进本地曲库，可以直接在 Track Studio 打开设备上的歌单。Windows 和 macOS 都支持读取 **Device Library** 和 **OneLibrary**。

## 把设备歌单复制到本地

1. 插入用 rekordbox 导出过歌单的 U 盘，在 Track Studio 的设备列表中展开对应的盘。打开目标歌单，可按原曲序浏览并试听。
2. 右键点击设备歌单。如果还想逐首试听筛选，选 **复制到筛选库**。如果已经定下选曲，选 **复制到精选库**。
3. 复制完成后，打开本地目标歌单，载入一首在设备上设过标记的曲目。原来的 **Hot Cue、Memory Cue 和 Loop** 会随曲目保留，可以直接跳到熟悉的位置试听。

<ProductShot kind="usb" alt="rekordbox U 盘歌单中的五首曲目及波形、速度和调性" />

## 用 U 盘歌单新建或补充 SET

右键点击 U 盘上的普通歌单，根据目标选择操作。

- 选 **导入到 SET 库**，用这张歌单新建一个 SET。
- 选 **加入 SET 歌单**，再选择已有的 SET，把整张歌单追加到末尾。

如果出现 **加入 SET · 继承标记** 弹窗，勾选要保留 Hot Cue、Memory Cue 和 Loop 的曲目。未勾选的曲目也会加入 SET，初始不带标记。

## 如果还要整理 U 盘

要在设备上调整曲序、新建/移动歌单或编辑 Cue，先关闭 rekordbox，再在 Track Studio 中打开对应的设备歌单。对于同时包含 **Device Library** 与 **OneLibrary** 的 U 盘，可在设备菜单中执行双库合并、同步与并排冲突对照。

重新分析的结果会保存在盘内 `.frkb/analysis/`，不会自动改写设备原生数据。需要时可手动写回节拍网格/BPM、调性与备注标签块。恢复显示 U 盘原始数据不会撤销已写回的更改。

## 查看 U 盘演出历史与录音

侧栏的 **演出历史** 标签页以只读方式展示 CDJ 记下的实际播放顺序。要导入或删除某场记录，右键点击 U 盘，选择 **查看演出历史**。

- **导入场次**。打开场次，点击 **加入 SET 歌单**，再选择已有的 SET。若部分音频缺失，可以只导入其余曲目。
- **单独删除场次**。在场次列表里右键点击目标场次，选择 **删除此场历史** 并确认。只会删除该场的播放记录，U 盘上的音频文件和已导入的 SET 歌单都会保留。

在侧栏的 **录音** 标签页，可以浏览、试听 `PIONEER REC` 目录下的 `.wav` 录音，并导入到 Track Studio 录音库。

[查看支持的 DJ 曲库](../index.md#sources)
