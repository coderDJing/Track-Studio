# U 盘曲库的 FRKB 随盘分析与写回设计

适用范围：**仅限 U 盘曲库**——Pioneer U 盘（Device Library / OneLibrary）与天龙 Engine DJ U 盘。
Rekordbox 本机库维持只读不分析、不写回。本文替代《Rekordbox 外部库只读维护边界》中针对 U 盘曲库“禁止重新分析”的条款，其余只读约束（不自动分析、不用本机历史缓存冒充设备数据）继续有效。

## 1. 两层数据

- **设备演出层**：U 盘 `PIONEER/`（`export.pdb`、`exportLibrary.db`、ANLZ）与 `Engine Library/`（`m.db`）中由 DJ 软件维护的 BPM、Key、网格、波形、Cue，是 CDJ / XDJ / 天龙设备演出时实际读取的数据。
- **FRKB 随盘扩展层**：用户在 FRKB 中对 U 盘曲目**主动**执行“重新分析曲目”后产生的结果，持久化在**当前 U 盘自身**的隐藏目录 `<U盘根目录>/.frkb/analysis/` 中，随盘跨电脑漫游，绝不自动改动设备演出层，也不往本机 SQLite 留存 U 盘缓存。
- 不自动分析：插盘、打开歌单、播放、双轨加载都不会触发 FRKB 分析；只有用户在右键菜单或播放器菜单中主动发起“重新分析曲目”才会写入 `.frkb/analysis/`。

## 2. 显示规则

- 某项存在 FRKB 随盘结果时，FRKB 界面直接优先显示 FRKB 结果（列表保持干净，不额外贴小标）；鼠标悬停在被覆盖的 BPM / 调性单元格时气泡提示 `U 盘原值`，右侧「曲目信息 (`i`)」侧栏展示「U 盘原始数据对照」，曲目右键提供「恢复 U 盘原始数据」可单曲/多选还原。
- 能量、段落等设备层没有的字段，存在 FRKB 结果即直接显示。
- 网格时间轴对齐：FRKB 网格在设备时间轴上显示（按设备 `timeBasisOffsetMs` 与 FRKB `timeBasisOffsetMs` 的差值平移），Cue 仍来自设备层，二者共用同一时间基。
- 显示 FRKB 网格时，该曲目的设备网格微调/编辑入口自动停用（避免盲改看不见的设备底层网格）；需先写回 U 盘或清除 FRKB 分析数据。

## 3. U 盘 `.frkb/analysis/` 无长连接存储结构

为避免可移动盘（FAT32 / exFAT）上常驻 SQLite 连接导致系统“设备被占用无法安全弹出”或暴力拔盘坏库，采用**零常驻文件句柄**的文件存储：

- 目录：`<U盘根目录>/.frkb/analysis/`（创建 `.frkb` 时在 Windows 上自动标记 `+h` 隐藏属性；严禁写入 `PIONEER/` 或 `Engine Library/` 目录内部）。
- `manifest.json`（`version: 1`）：
  - 以盘内相对路径规范键（POSIX 分隔符，大小写不敏感匹配）索引各曲目记录：`{ relativePath, size, mtimeMs, updatedAtMs, info, waveform? }`。
  - `info` 保存轻量 `ISongInfo` 分析字段（Key、网格 V2、能量、段落及 `externalBeatGridPreference` / `externalWaveformPreference` 标记）。
  - `waveform` 保存波形元数据 `{ fileName, version, sampleRate, step, duration, frames, bytes }`。
  - 写入策略：内存中维护每盘快照，高频分析落盘通过单飞合并队列（约 180ms 合并窗口）序列化写出，每次写同目录 `.tmp` 后 `rename` 原子替换，写完即刻关闭句柄。
- `waveforms/<sha256>.wf`：单曲压缩波形帧二进制（`encodeMixxxWaveformData` payload），同样采用 `.tmp -> rename` 原子落盘，按需单次 `readFile` 读取。
- 弹出协同：`pioneer-device-library:eject-drive` 执行前先 `flush` 该盘待写队列并卸载内存状态，确保零句柄占用。

## 4. 清理机制

1. **读时校验**：叠加或读取缓存时核对音频 `size + mtimeMs`，不匹配或文件 `ENOENT` 立即剔除该条目并删除对应 `.wf`。
2. **整盘巡检**：U 盘曲库树加载成功后（每盘每 10 分钟至多一次）及在 FRKB 中从 U 盘删除曲目/歌单后，逐条核对 `manifest.json` 对应音频文件與孤立 `.wf` / `.tmp` 文件；音频确认 `ENOENT` 或 `size + mtimeMs` 已变才删除，其他瞬时 I/O 错误一律保留。若全部条目清空，顺手删除空的 `waveforms/` 与 `manifest.json`。
3. **写回后消重**：某项（网格+BPM 或 Key）显式写回 U 盘演出库成功后，立即从 `manifest.json` 中移除该项（无剩余项且无波形时整条移除），保证同一属性只有一份真值。
4. **手动一键清理**：U 盘图标右键菜单提供“清除 FRKB 分析数据”，展示曲目数与占用体积，确认后清空 `<U盘根目录>/.frkb/analysis/` 并刷新当前打开的该盘视图。

## 5. 显式写入当前 U 盘设备原生数据

写回是独立的手动操作：曲目右键按当前 U 盘类型明确显示**写入当前 U 盘（CDJ 原生数据）**或**写入当前 U 盘（天龙原生数据）**（避免“曲库”一词与电脑桌面软件混淆，且重新分析永不静默改动原盘原生数据）。点击后弹出勾选弹窗（记忆上次勾选与自定义缩写），并复用现有 U 盘暂存、读回校验、提交与共享分析文件确认链路。

| 分析项 | Pioneer Device Library / OneLibrary | 天龙 Engine DJ U 盘 |
| --- | --- | --- |
| 网格 + BPM | `shift-grid` 新增 `replace` 命令：整份替换 PQTZ 拍点并同步目录 `bpm100`（双库同步盘自动双写），写后移除 `.frkb` 网格副本 | `replace-grid`：保留默认网格 bank0 与尾部扩展字节，替换调整后网格 bank1，更新 `Track.bpmAnalyzed` / `bpm`，写后移除 `.frkb` 网格副本 |
| 调性（Key） | `set-key`：按调性归一化匹配或新增 `keys` 表记录并写回 `key_id`（双库同步盘两库分配一致 `key_id` 并更新 baseline），写后移除 `.frkb` 调性副本 | `set-key`：更新 `Track.key` 与 `PerformanceData.trackData` 内调性字段及变更标记，写后移除 `.frkb` 调性副本 |
| 曲目备注标签块 | `set-energy-comment`：支持勾选 Camelot 调性、综合能量、舞池能量、律动、推动力、Drop 冲击、Breakdown 对比、前奏/尾奏小节数及变速 BPM 范围，支持用户自定义每个标签的缩写前后缀并实时预览，在 `djComment` 开头幂等替换，完整保留原备注及 `[Promo]` / `[2024]` 等非分析括号 | `set-energy-comment`：在 `Track.comment` 开头幂等写入或替换自定义标签块，完整保留原备注文字 |
| 波形、段落 | 设备无对应可写字段，保留在 `.frkb/analysis/` 随盘使用 | 同左 |

已知限制：Pioneer ANLZ 的 PSSI 乐句段按拍号索引，整份替换网格后与现有网格编辑一致，仅保留原 PSSI 头而不重算设备端乐句。
