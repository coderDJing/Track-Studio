# AGENTS.md — FRKB / Track Studio 协作约定

> 本文件约定所有 agent 在本仓库的工作方式。标为「红线」的章节不可违反；其余章节同样是默认要求，偏离时必须在交付说明里讲清理由。

## 1. 项目结构

- `src/main/`：Electron 主进程（应用生命周期、原生桥接、IPC handler）。
- `src/preload/`：contextBridge 层，向 renderer 暴露受控 API。
- `src/renderer/`：Vue 3 UI、Pinia store、样式、i18n 资源。
- `src/shared/`：跨进程工具与共享逻辑；`src/types/`：共享 TS 类型。
- `rust_package/`：Rust N-API 模块，测试在 `rust_package/__test__/`。
- `resources/`：应用静态资源；`build/`：打包资源；`vendor/`：随包分发的 ffmpeg / chromaprint 二进制；`out/`：构建输出；`docs/`：VitePress 文档站。

### 1.1 按问题找代码

| 遇到的问题 | 从哪里查起 |
| --- | --- |
| 某个曲库的曲目右键菜单缺项，或点击后行为异常 | 先确认曲库来源。[首页](src/renderer/src/pages/homePage.vue)按窗格的 `djPlaylist` 选择 DJ 曲目区或普通曲目区。普通曲目区查[菜单项](src/renderer/src/pages/modules/songsArea/composables/songItemContextMenuMenus.ts)和[动作分发](src/renderer/src/pages/modules/songsArea/composables/useSongItemContextMenu.ts)，DJ 歌单查 [usePioneerSongContextMenu](src/renderer/src/pages/modules/pioneerSongsArea/usePioneerSongContextMenu.ts)，iCloud 曲库查 [icloudSongContextMenu](src/renderer/src/utils/icloudSongContextMenu.ts)。 |
| 只知道界面上的中文文案 | 从仓库根目录搜原文，如 `rg -n -F '重新分析曲目' src/renderer/src/i18n/locales/zh-CN`。同一文案可能对应多个键，这里的菜单键是 `tracks.clearTrackCache`。再用 `rg -n -F 'tracks.clearTrackCache' src/renderer/src` 找到对应曲库的处理分支。“智能歌单”原称“常用筛选”，规则保存在 [savedSongFilters](src/renderer/src/stores/savedSongFilters.ts)，普通曲库和 DJ 曲库的列表逻辑分别查 [useSavedFilterPane](src/renderer/src/pages/modules/songsArea/composables/useSavedFilterPane.ts) 和 [useDjSavedFilter](src/renderer/src/pages/modules/pioneerSongsArea/useDjSavedFilter.ts)。 |
| 普通歌单后台刷新时闪动、丢选区或跳动滚动位置 | 从 [useSongsLoader](src/renderer/src/pages/modules/songsArea/composables/useSongsLoader.ts) 跟踪加载与刷新。行是否等价看 [songListItemCompare](src/shared/songListItemCompare.ts)，旧行引用如何复用看 [planSongListMerge](src/shared/playlistViewMerge.ts)，主进程如何核对视图快照看 [playlistViewSnapshotService](src/main/services/playlistViewSnapshotService.ts)。刷新约束见 §4.2。 |
| 手动批量分析没有启动，或选中的 BPM、波形等分析项没有入队 | 从 [manualKeyAnalysis](src/renderer/src/utils/manualKeyAnalysis.ts) 查看发往 `key-analysis:queue-manual-batch` 的分析目标，在 [keyAnalysisHandlers](src/main/ipc/keyAnalysisHandlers.ts) 核对主进程接收的参数。任务已入队但迟迟未执行时，再看 [keyAnalysisQueue](src/main/services/keyAnalysisQueue.ts) 的调度和并发限制。 |
| 写入 Engine DJ、Serato 或 Traktor 歌单失败 | 从[外部歌单写入入口](src/renderer/src/utils/externalLibraryPlaylist.ts)确认目标曲库。Engine DJ 走 `external-library:mutate`，Serato 和 Traktor 走 `external-library:import-tracks`。沿相应通道进入[主进程处理代码](src/main/ipc/externalLibraryHandlers.ts)。 |
| 只有某个独立窗口显示异常或打不开 | 在[构建配置](electron.vite.config.ts)的 renderer 输入列表找到该窗口的 HTML。显示异常时，从 HTML 的模块脚本跟到 Vue 根组件；打不开时，用 HTML 文件名在主进程反查加载位置。例如迷你播放器封面可搜 `rg -n -F 'miniPlayerCover.html' src/main`。 |
| 设置修改后生效，重启却恢复默认 | 先用字段名查 [UI_SETTING_KEYS](src/shared/uiSettings.ts)。例如音频输出设备 `audioOutputDeviceId` 由 [renderer 读写 localStorage](src/renderer/src/utils/uiSettingsStorage.ts)，主进程保存配置时会剔除该字段。对于写入主进程配置文件的设置，依次查[保存逻辑](src/main/settingsPersistence.ts)和[启动时加载与合并默认值的逻辑](src/main/bootstrap/settings.ts)。 |

## 2. 环境与命令

### 2.1 常用命令

| 命令 | 作用 |
| --- | --- |
| `pnpm install` | 安装根依赖 |
| `pnpm run dev` | 启动 Electron + Vite 开发流程 |
| `pnpm run build` | 构建 main / renderer 到 `out/` |
| `pnpm run build:win` / `build:mac` | 通过 electron-builder 打包安装包 |
| `pnpm run docs:dev` | VitePress 文档站开发服务器 |
| `pnpm run docs:build` | 构建文档站到 `docs/.vitepress/dist/` |
| `pnpm run docs:preview` | 本地预览已构建的文档站 |
| `pnpm run lint` / `pnpm run format` | 应用 ESLint / Prettier 规则 |
| `cd rust_package && napi build --platform --release` | 编译原生模块（需要 `@napi-rs/cli`） |
| `cd rust_package && yarn test` | 运行 `ava` 测试 |

### 2.2 macOS 首次构建

- 依赖 Homebrew `ffmpeg`：`rust_package` 静态链接 libavcodec / libavformat / libavutil / libswresample。
- 这些静态库与头文件按约定不入库；`scripts/ensure-rust-package-native.mjs` 会在缺失时从 `brew --prefix ffmpeg` 自动复制并校验架构。
- 完整步骤与常见错误见 `docs/development/macos-local-build.md`。

### 2.3 平台范围

- FRKB 不做 Linux 平台。`build:linux` 仅视为历史残留脚本，禁止将 Linux 作为正式支持、发布、验收或修复目标继续扩展。

## 3. 代码规范

### 3.1 格式与命名

- 缩进 2 空格；LF 换行；去除行尾空白；文件以换行结尾。
- Prettier：单引号、不加分号、`printWidth: 100`。
- ESLint 继承 Vue 3 + Electron toolkit 配置；组件名允许单词命名。

### 3.2 类型与兜底

- 禁止编写非必要的 `any` / `as any`。优先使用明确类型，其次 `unknown` 配合运行时守卫，最后才允许保留极少数有充分理由的边界类型。
- 禁止用「兜底 / fallback / 回退到系统环境」代替真正修复。如需临时兜底，必须明确标注为临时措施，并继续修复根因后方可交付。

### 3.3 Renderer UI

- 界面遵循 VS Code 的设计语言：控件紧凑对齐，图标简洁，使用主题色表达选中、焦点与进度等状态。
- 禁止使用原生 DOM `title` 属性做悬停提示。按钮说明、状态说明、路径/文件名完整内容展示、文本省略后的悬停提示，统一使用现有 `bubbleBox.vue` 气泡框组件或基于它的明确封装。
- 以上仅限原生 DOM `title` 属性；自定义组件自身的 `title` prop 若不下沉为原生 DOM 属性，可以按组件设计继续使用，但禁止借此变相把提示文案重新落回原生 `title`。
- `disabled` 按钮、图标按钮、输入框包装层等 hover 不稳定场景，同样必须通过可悬停的外层锚点接入 `bubbleBox`，禁止为省事退回原生 `title`。
- 新增或修改 UI 时必须同时适配并检查 `theme-light` 与 `theme-dark`，禁止只按单一主题交付。颜色、背景、边框、阴影、伪元素、canvas 绘制、worker 绘制都应优先走主题变量；日间模式下所有波形区域必须使用统一灰色底色变量（如 `--waveform-bg` / `--waveform-bg-elev`），避免 RGB 波形直接落在白底上。
- 按钮与菜单项文案末尾禁止加省略号（`…` 或 `...`），即使点击后会打开弹窗、二级面板或文件选择器也不要追加省略号。

- Mixtape 产品范围：工程版本历史、命名版本和历史版本恢复不列入后续功能；编辑操作继续支持撤销与重做。

### 3.4 文件规模与拆分

- 单个代码文件不应超过 1100 行，超过必须拆分，拆分后的模块位置与命名应符合现有项目结构与习惯。
- 用户明确指定上限 `N` 时，拆分后所有相关文件（含原文件与新拆出的文件）都必须 `<= N`；用户未指定则按 `<= 1100` 行执行。
- 「拆分」必须是真拆分：禁止把主体逻辑整体挪到一个新文件后，仅在原文件保留单行转发/导入；原文件必须保留清晰且有实际价值的职责边界与实现。
- 拆分完成后必须执行行数校验，并在交付时明确给出每个相关文件的实际行数，确保可核验。
- 不要在每次普通代码修改后都主动检查全量代码文件行数。只有准备提交、用户明确要求拆分或检查行数，或当前修改明显会让目标文件长期超过 1100 行时，才执行行数检查并按规则拆分。
- 临时运行时排查期间，如果仅因新增调试日志导致代码文件超过 1100 行，可以暂不拆分；调试日志按「5.2 调试日志」在交付或提交前删除，删除后仍超过 1100 行才需要拆分。若用户明确要求把诊断日志提交上去，允许保留并提交这类日志，但必须保持轻量、阈值化、目的明确。

## 4. 红线

### 4.1 Electron IPC 通道一致性

- 定位已有通道时，在整个 `src/main` 搜完整通道名，例如 `rg -n -F 'external-library:import-tracks' src/main`。只知道功能模块时，从[主进程入口](src/main/index.ts)跟踪对应注册函数的导入路径。网易云、SET 同步和精选库同步都在各自模块的 `ipc.ts` 中注册通道。
- 新增或修改 `ipcMain.handle`、`ipcMain.on`、`ipcMain.handleOnce` 等主进程 IPC 通道时，必须同步检查 `src/preload/index.ts` 的安全白名单：`exactInvokeChannels`、`exactSendChannels`、`exactListenChannels` 以及对应的前缀白名单。Renderer 只能调用已明确放行的通道。
- 不允许只注册主进程 handler 而遗漏 preload 白名单。这类遗漏会让 renderer 调用被安全层拦截，在未捕获 rejection 时表现为「点击没有反应」。
- 每次新增 IPC 通道后，交付前至少运行 `npx vue-tsc --noEmit` 和 `pnpm run build`，并用 `rg` 对照主进程注册名、preload 白名单名和 renderer 调用名。通道若是动态拼接的，必须验证实际展开后的完整通道名仍被白名单覆盖。

### 4.2 歌单打开与后台刷新

- 后台核对、重扫、增量补丁绝不能让用户看见列表「退出重进」或不断闪动。刷新必须就地合并：等价的行复用旧对象引用（`src/shared/playlistViewMerge.ts` 的 `planSongListMerge`），禁止用整份新列表覆盖 `originalSongInfoArr` 让 Vue 重建所有行。
- 后台刷新禁止重跑首次打开的渐进渲染，禁止重置滚动位置 / 选中项 / 当前播放行。内容完全没变化时必须**一个 UI 动作都不做**（连赋值都不做）。连续到达的多个刷新事件必须合并成一次（最新优先 + 单飞）。
- 行等价判定必须由主进程与 renderer 共用 `src/shared/songListItemCompare.ts`；两边各写一套会导致反复推空补丁或漏刷新。
- 视图快照（`playlist_view_snapshot`）只服务「读 / 展示」。移动、删除、改标签、写分析、导出 rekordbox XML、云同步对账等任何写操作都必须先走精确磁盘核对，禁止读快照。

### 4.3 网络与代理

- 任何对外网络请求都必须遵守用户当前网络环境：用户开启 VPN / TUN 时应跟随系统路由；用户配置系统代理 / PAC 时必须显式接入系统代理，不能绕过。
- 主进程新增外部 HTTP 请求时，禁止直接写裸 `fetch`，必须复用现有系统代理链路（如 `getSystemProxy()` + `ProxyAgent` 或统一封装），确保请求自动走用户已开启的 VPN / 代理。
- Renderer 禁止直接发起新的外部网络请求。涉及外部服务统一下沉到主进程代理层处理，再由主进程按系统代理规则发出。

## 5. 验证与调试

### 5.1 测试与类型检查

- Rust 模块测试位于 `rust_package/__test__/`，命名遵循 `*.spec.mjs`。
- JS / TS 测试使用 Vitest。在仓库根目录运行 `pnpm exec vitest run <spec 文件路径>` 可执行单个测试文件；按功能分组的 `test:*` 命令见 [package.json](package.json)。新增测试套件放在被覆盖代码附近，并说明运行方式。
- 代码修改完成后必须运行 `npx vue-tsc --noEmit`；若存在错误，必须先修复再交付。

### 5.2 调试日志

- 涉及运行时排查、交互链路排查、状态机排查时，默认把调试日志写入 `log.txt` 可落盘链路，不要依赖浏览器控制台临时输出。
- 通过 `pnpm run dev` 启动的开发模式下，`log.txt` 固定在当前项目根目录；只有打包运行时才读取 Electron `userData` 目录下的 `log.txt`，禁止混淆两者。
- Renderer 侧调试信息应通过现有 console bridge / `outputLog` / 主进程 `log` 体系进入 `log.txt`，确保用户复现一次后 agent 可以自行读取日志继续排查。
- 禁止把「请把控制台日志复制给我」当成默认方案。除非日志链路本身损坏，否则应优先自行读取 `log.txt`。
- 常驻代码里禁止保留非报错落盘日志：提交前默认必须清理 `log.info` / `log.warn` / `log.debug`、普通 `console.log` / `console.info` / `console.warn` / `console.debug`，以及各类 trace 型 `outputLog`，默认只保留真正的错误/异常日志。只有在当前任务明确需要运行时排查时，才允许临时增加非错误调试日志，且必须走 `log.txt` 链路、默认在交付前删除。
- 若用户明确要求把诊断日志提交上去用于排查未来偶发问题，可以保留并提交，但必须说明触发条件、字段含义和后续清理条件，且保持最小范围、轻量、可检索、可关闭或有明确阈值；禁止把泛滥 trace 当成常驻日志提交。
- `pnpm run dev` 启动阶段的开发提示、脚本提示、端口提示等输出，默认只打印终端，不写入 `log.txt`。这类输出应使用开发脚本/终端控制台，不要接入主进程 `log` 或 renderer `outputLog` 落盘链路。

## 6. 交付

### 6.1 提交与 PR

- 提交信息使用 Conventional Commit 前缀，scope 可选，例如 `feat(ui): ...`、`fix(player): ...`、`refactor(...)`、`docs(...)`。
- 提交信息必须使用中文，同时保留 Conventional Commit 结构。
- 走 PR 时，需包含清晰的 summary 与测试说明，UI 改动附截图，关联相关 issue，并说明对打包或原生模块的影响。

### 6.2 发布

- 「发布预发布版本」默认执行：`package.json` 版本号改为 `X.Y.Z-rc.<当前时间>`（时间格式 `YYYYMMDDHHmm`），提交，**先 push main**，再打同名 tag 并 push tag 触发发布流程。禁止在新 RC 发布成功前手工清理仍作为回退的上一版 RC。
- 当前版本是正式版（不含 `-rc`）且要求预发布时，自动把补丁位 +1（`Z+1`，逢 10 进 1，例如 `1.1.9 -> 1.2.0`），再加 `-rc.<当前时间>` 并发布。
- 「发布正式版」时，去掉 `-rc.` 及其后的时间后缀，仅保留 `X.Y.Z`。核对上一正式版以来的实际改动，参照 [.github/release-notes/2.0.2.md](.github/release-notes/2.0.2.md) 编写面向用户的中英文更新说明，保存到 `.github/release-notes/X.Y.Z.md`。正式版禁止使用自动生成的说明或 Full Changelog 链接。说明与版本号一起提交，**先 push main**，再打同名 tag 并 push tag 触发发布流程。
- GitHub Release 和安装包发布成功后，RC 和正式版各保留本次版本及上一版已成功发布的同类版本。工作流只清理早于上一版的同类应用 Release 和对应 tag，以及同范围内没有 Release 的 tag。Demucs 等运行时资源不参与清理。
- 发布顺序固定：提交 → push main → 打 tag → push tag。
- 发布工作流触发后，默认不跟踪、不轮询、不等待远端构建及发布结果；只有用户明确强调需要盯构建流程时才持续跟进。

### 6.3 文档

- 未经维护者明确同意，不得修改 `README.md` 或 `readme/README_CN.md`。

### 6.4 提示词交付

- 用户索要提示词时，每次都必须在回复中给出完整、自包含、可直接复制使用的提示词；即使只修订其中一部分，也必须重新提供完整版本。禁止只给修改片段、要求用户自行替换或拼接，或用「其余保持不变」省略内容；文件链接不能代替回复中的完整提示词。
- 跨电脑、跨会话的接手提示词不得假定目标机器的盘符、用户名、绝对路径或已有会话上下文。优先让接手方核对当前工作区的仓库身份，确认根目录后使用仓库相对路径；无法确认项目位置时再询问用户。

### 6.5 配置与安全

- 本地配置复制 `env.example` 为 `.env`；禁止提交任何密钥。
- 更新 `vendor/` 下的二进制时，必须同步检查 `electron-builder.yml` 的打包路径。

## 7. 按需脚本

非日常开发路径的脚本，主要用于数据集与样本维护。

### 7.1 rekordbox 样本预分拣

脚本 `scripts/move_rekordbox_playlist_grid_diffs.py`，完整用法见 `drafts/rkb-benchmark-workflow/分拣脚本.md`。

- **Python 环境**：`vendor/demucs/win32-x64/runtime-cpu/python.exe`（含 torch、soxr、beat_this 等 ML 依赖）。Rekordbox bridge 子进程会自动使用 `vendor/rekordbox-desktop-runtime/win32-x64/python/python.exe`。
- **人工流程**：固定为 `Upan -> test -> needReview -> review`。艾特 `分拣脚本.md` 时从 Upan 取 500 首，分拣后用户把 test + needReview 的本轮剩余项移入 review；艾特 `准备好rkb新样本.md` 时只从 review 的 report 绑定完整 roster 创建 consumed development batch。禁止绕过统一入口手工拼接 truth / benchmark / sealed 命令。
- **数据集注册表**：中央 `rkb-dataset-registry.json` 必须先一次性覆盖历史 3745 个 consumed 样本，并具备不可变 `familyId`、完整 Chromaprint、`batchId` 和 `batchStatus = consumed`。注册未完成时禁止 fresh prepare/evaluate；fresh/evaluating/exposed 记录禁止进入 development split。split / LOBO 必须先按固定纯音频 policy 合并为 `isolationFamilyId`，禁止只按 exact family 声称无泄漏。
- **首次迁移**：固定按历史批次执行 `import-consumed`，全部导入后执行 `initialize-registry --expected-track-count 3745`，并用重复的 `--expected-batch <batchId>=<数量>` 锁死 `current1407 / blind608 / old377 / new357 / test327 / test353 / test316` 七批。`rebuild-registry` 只用于初始化后的派生视图重建。
- **数据库根目录**：只认 `.env` 的 `FRKB_BENCHMARK_DATABASE_ROOT` / `FRKB_DEV_DATABASE_URL`，禁止脚本自行猜盘符或加盘符回落。D 到 G 的文件迁移未完成时禁止切换配置、禁止按迁移中的目录瞬时数量初始化 registry。当前 FRKB-5 已切到 `G:/FRKB_database-E`，历史 baseline 为 7 批 / 3745 首；禁止回退到已不存在的 D 盘目录。
- **身份计算**：PCM / Chromaprint 默认使用 `audio-identity-cache`，按 16 首分块断点续算。缓存命中仍必须重算 asset SHA-256 并校验文件大小、mtime、helper SHA 和参数；缓存只能减少重复解码，不能代替身份校验。
- **旧 manifest**：G 盘旧 `.frkb_audio_library_manifest.json` 是 registry 建立前的 1916 首迁移快照，仅作历史记录。当前数据权威源是 `rkb-dataset-registry.json` + baseline，禁止再拿旧 manifest 判断样本总数或根目录。
- **test 差异分拣**：属于 pre-review label QA。完整 roster、audio SHA-256、solver/hash 必须先写入 report，再按同一 report 把差异项移至 `needReview`。旧算法的这次比对不改变未来候选的证据资格；只有 review batch 被用于训练/调参后，才不能验证使用过它的同一候选。review prepare 必须按 report 绑定整批 roster 与音频身份；缺 fingerprint 或近重复时 fail closed。
- **并发限制**：同一时刻只允许一个 fresh/evaluating/exposed 批次。存在活动批次，或 `sealed-intake` 除 `.frkb.uuid` 外仍有内容时，必须先 finalize/清理，禁止强行 prepare。`.frkb.uuid` 是资料库节点身份标记，必须保留。
- **写回流程**：先跑 dry-run。若 `errorTrackCount == 0`，固定使用已生成报告的 `--from-report <report> --apply` 写回，不重新分析后直接 apply，也不需要再次询问用户。写回前必须校验 report 的 solver/snapshot 身份和 playlist `rowKey`。若要把本批纳入训练/调参，使用 `prepare --playlist review --reviewed-development --triage-report <report>` 直接 consumed；之后禁止根据本批结果调参后再用本批证明同一候选提升。旧 consumed 数据维护才可传 `--consumed-maintenance`。

### 7.2 Upan 源头清理

- `scripts/move_upan_non_integer_bpm_tracks.py`，默认 dry-run，确认后加 `--apply`。
- 固定顺序：先从 `Upan` 直接移除 current truth 重复曲目和源歌单内部重复多余项，再将剩余曲目里 UI BPM（bridge `bpm` 字段）非整数的移动到 `upanNonIntegerBpm`。
