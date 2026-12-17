export const zhHome = {
  nav: ['演出准备', '完整功能', '下载'],
  title: ['终结混乱的', 'DJ 音频工作站'],
  intro: '从一批新歌里挑出想放的，用双轨试好衔接，再把曲序排成下一场 SET 或 Mixtape。',
  original: '查看原图',
  heroAlt: [
    'Track Studio 双轨工作区，上轨为主轨，下轨已开启 Beat Sync，两轨带外侧段落条的拍线在 128 BPM 下对齐；下方为筛选库与我的标签、分析锁列',
    'Mixtape Studio 工作区截图，展示双主轨 16 小节交接与音量/低频曲线、采样轨转场音效、全局 BPM 速度线及下方交接面板'
  ],
  steps: ['Mixtape 混音', '筛选曲库', '双轨试听'],
  dedup: {
    title: '文件名改过，这首歌还重复吗？',
    body: '同一份音频可能散在几个歌单里，封面和标签也各不相同。给歌单做指纹去重，可以按音频内容找出多余副本。',
    notes: [
      [
        '两种比对方式',
        '想识别换过标签的副本时选音频内容哈希。只想找完全相同的文件时选整文件哈希。'
      ],
      [
        '移除后还能找回',
        '完成后可查看扫描数和移除数。移除的曲目进入回收站，可以恢复到原歌单或另选目标歌单。'
      ]
    ],
    caption: 'Dance Selections 歌单 · 添加一份副本后，查看桌面版的去重结果'
  },
  deckNotes: [
    [
      '检查节拍与段落',
      '大波形外侧显示段落条与边界引导线。遇到速度漂移的录音，可确认目标 BPM 并另存校正副本；支持 ±12 半音移调试听。'
    ],
    [
      '找下一首与标记',
      '打开「找下一首」按调速范围与能量走向筛歌，并直接在概览波形点击试听；每轨提供 8 个 Hot Cue、Memory Cue 与 Loop。'
    ],
    [
      '留下试混',
      '默认开启 Beat Sync，配合 -6 LUFS 自动增益、交叉推子和三段 EQ 试过渡。满意时把双轨输出录成 WAV 存进独立录音库。'
    ]
  ],
  mixNotes: [
    [
      '带去演出',
      'SET 支持自动排歌、锁定排歌块与演出前解码体检，可导出带序号和 M3U8 的文件夹、.frkbset 离线包或直接写入 DJ 曲库。'
    ],
    [
      '发布连续混音',
      '2 条主轨配采样轨与口播轨，内置转场预设、冲突避让、53 种 DJ 效果器与 VST3 机架；支持 WAV/FLAC/MP3、1080p MP4 视频、分轨总线及 Ableton/DJ 工程导出。'
    ]
  ],
  stem: {
    title: '只想留下人声，或单独拿出鼓组？',
    body: '在单曲的 Stem 工作台里，用 Demucs 把一首歌分成人声、鼓组、贝斯和其他伴奏四轨。准备过渡时，可以逐轨试听，再决定哪些声部要用。',
    notes: [
      ['导出分轨', '选好声部后导出 WAV，在其他制作软件中继续编辑。'],
      [
        '按需下载模型',
        '基础模型（htdemucs）与可选超高质量模型（htdemucs_ft）均按需下载；Windows 支持 CUDA/XPU/DirectML，Apple Silicon 支持 MPS。'
      ]
    ],
    caption: '《Disco Medusae》实测分轨 · 鼓和贝斯清晰，人声轨接近静音'
  },
  usb: {
    title: '插上演出 U 盘，看见原来的歌单。',
    body: '直接展开 rekordbox 或 Engine DJ 的本机库与 U 盘目录树，查看曲序、波形与标记。Device Library、OneLibrary 与 Engine Library 都能读取。',
    notes: [
      [
        '从设备挑歌与核对',
        '把 U 盘曲目复制到本地库时保留 Hot Cue、Memory Cue 和 Loop。rekordbox U 盘支持双库合并同步与冲突对照，也可浏览导入 PIONEER REC 录音。'
      ],
      [
        '整理与写回 U 盘',
        '支持调整 U 盘曲序、编排同盘曲目及编辑 Cue 与网格；重新分析结果保存在盘内 .frkb/analysis/，并可写回拍格/BPM、调性与备注标签块。'
      ]
    ],
    caption: 'rekordbox U 盘示例 · Dance Selections 曲目列表'
  },
  cloudTitle: '换一台电脑，接着准备。',
  cloud: [
    [
      '精选库与 SET 同步',
      '双向同步精选库与 SET 库的歌单树、音频与分析数据；SET 同步覆盖按槽位 Hot Cue、排歌块与分析锁。',
      '搜索、发现与同步'
    ],
    [
      '网易云曲库',
      '扫码浏览「我喜欢的音乐」、自建与收藏歌单及专辑。下载后复制到本地可先比对指纹，跳过已有曲目。',
      '网易云曲库'
    ],
    [
      'QQ 音乐',
      '支持 QQ、微信或 QQ 音乐 App 扫码登录，浏览歌单与专辑并试听或下载（最高可用 / FLAC / MP3）。',
      'qq-音乐曲库'
    ],
    [
      'iCloud Drive',
      '在 macOS 侧栏浏览 iCloud 文件夹。仅存于云端的音频会在试听或复制时按需下载。',
      'icloud-drive-仅-macos'
    ]
  ],
  library: {
    title: '把想放的歌，留在精选库。',
    body: '新歌先放进筛选库，用智能歌单、我的标签与全局暂存箱快速归类。软件里的歌单，对应的就是磁盘上的文件夹。'
  },
  decks: {
    title: '这两首歌，接得上吗？',
    body: '上轨《EDM Detection Mode》以 128 BPM 播放。下轨《Electrodoodle》原速为 120 BPM，开启 Beat Sync 后跟随上轨。点播放或拖动波形，观察两轨对齐的拍线。',
    label: '双轨横推 · 波形演示',
    note: '可拖动波形和交叉推子，演示为静音'
  },
  set: {
    title: '排好曲序，再把过渡做细。',
    body: '用 SET 歌单安排出场顺序、自动排歌并估算演出时长。制作 Mixtape 时，在双主轨与采样/口播轨上打磨过渡、自动化和母带响度，再一键导出。',
    link: '查看 Mixtape 与 Stem 功能'
  },
  explore: '接入你已有的曲库',
  integrations: [
    [
      'rekordbox',
      '读取本机与 U 盘歌单，支持 U 盘双库合并、录音导入与分析写回。',
      'rekordbox-本机与-u-盘曲库集成'
    ],
    [
      'Engine DJ',
      '浏览与编辑本机歌单、写入专用曲目目录，并支持 Denon/Engine U 盘编排与写回。',
      'engine-dj-本机与-u-盘曲库集成'
    ],
    ['Serato', '浏览和编辑 Crate，把选好的曲目写入 Serato 曲库。', 'serato-曲库集成'],
    ['Traktor', '读取原生网格，调整歌单顺序并写入 Traktor。', 'traktor-曲库集成']
  ],
  all: '全部功能与使用说明',
  finale: '下一场，从你的曲库开始。',
  support: 'Windows 10 及以上（x64） · macOS 12 及以上',
  win: '下载 Windows 版',
  mac: '下载 macOS 版',
  or: '或',
  license: '源码公开 · 非商业许可',
  appearance: ['切换到深色', '切换到浅色'],
  features: '/features',
  mixAnchor: 'mixtape-与-stem-工作流'
}
export const enHome: typeof zhHome = {
  nav: ['Workflow', 'Features', 'Download'],
  title: ['End the Chaos.', 'The Ultimate DJ Audio Workspace.'],
  intro:
    'Pick the keepers from a fresh crate, try transitions on two decks, and arrange your next SET or Mixtape.',
  original: 'View full image',
  heroAlt: [
    'Track Studio dual-deck workspace with the top deck as master and the lower deck beat-synced at 128 BPM with outer phrase rails above the Filter library, waveform previews, My Tags, and analysis locks.',
    'Mixtape Studio screenshot showing a 16-bar transition with volume and low-EQ curves across two main decks, sample-lane SFX, an expanded BPM tempo ramp, and the Transition Inspector below'
  ],
  steps: ['Mixtape Studio', 'Curate', 'Compare decks'],
  dedup: {
    title: 'Different filenames. Same recording?',
    body: 'A track can turn up in several crates with different artwork or tags. Run fingerprint deduplication on a playlist to find extra copies by audio content.',
    notes: [
      [
        'Choose what to compare',
        'Use an audio-content hash to catch copies with edited tags. Use a whole-file hash to find byte-for-byte duplicates.'
      ],
      [
        'Recover a removed track',
        'Review the scanned and removed counts. Removed tracks go to the recycle bin and can be restored to the original playlist or another target.'
      ]
    ],
    caption:
      'Dance Selections · Confirm to see the desktop result for a playlist with one extra copy'
  },
  deckNotes: [
    [
      'Check grids and phrases',
      'Inspect outer phrase rails and boundary guides alongside the detail waveform. Repair drifting BPM to a copy and audition ±12 semitone pitch shifts.'
    ],
    [
      'Find next track and cues',
      'Use Find Next Track by tempo range and energy direction, with click-to-audition overview waveforms. Each deck offers eight Hot Cues, Memory Cues, and loops.'
    ],
    [
      'Keep a rehearsal take',
      'Beat Sync starts enabled alongside -6 LUFS auto-gain, crossfader, and three-band EQ. Record the dual-deck output as WAV into a dedicated recording library.'
    ]
  ],
  mixNotes: [
    [
      'Take a SET to a gig',
      'Auto-order SETs with locked blocks and run full-decode pre-gig checks. Export numbered folders with M3U8 playlists, .frkbset packages, or write straight to DJ libraries.'
    ],
    [
      'Publish a continuous mix',
      'Two main deck lanes plus sample and voiceover lanes, 19 transition presets, clash fixes, 53 DJ FX, and a VST3 rack. Export WAV/FLAC/MP3, 1080p MP4 video, buses, and Ableton or DJ sets.'
    ]
  ],
  stem: {
    title: 'Keep the vocal. Isolate the drums.',
    body: 'Open a track in the Stem workbench to separate vocals, drums, bass, and other instruments with Demucs. Audition individual parts before choosing what to bring into a transition.',
    notes: [
      ['Export stems', 'Save the parts you need as WAV files for editing in another application.'],
      [
        'On-demand models',
        'Download the base (htdemucs) or optional ultra (htdemucs_ft) model when needed. Windows supports CUDA/XPU/DirectML; Apple Silicon supports MPS.'
      ]
    ],
    caption:
      'Disco Medusae · The separated drums and bass stand out. The vocal stem is nearly silent.'
  },
  usb: {
    title: 'Plug in the USB. Open your playlists.',
    body: 'Browse rekordbox or Engine DJ desktop and USB drives with track order, waveforms, and markers intact. Device Library, OneLibrary, and Engine Library are all supported.',
    notes: [
      [
        'Bring tracks in and sync',
        'Hot Cues, Memory Cues, and loops carry over when copied locally. Merge or sync rekordbox Device Library and OneLibrary with conflict review, and import PIONEER REC recordings.'
      ],
      [
        'Edit and write back',
        'Reorder playlists, arrange existing same-USB tracks, and edit cues and grids. Re-analysis stays in .frkb/analysis/ on the drive, with optional write-back for grids, key, and comment tags.'
      ]
    ],
    caption: 'Example rekordbox USB library · Dance Selections track list'
  },
  cloudTitle: 'Pick up on another computer.',
  cloud: [
    [
      'Curated & SET sync',
      'Two-way sync for Curated and SET libraries—trees, audio, and analysis, plus per-slot Hot Cues, locked blocks, and analysis locks for SETs.',
      'search-discovery-and-sync'
    ],
    [
      'NetEase Cloud Music',
      'Browse liked tracks, playlists, and saved albums from the sidebar. Check fingerprints when importing to skip existing tracks.',
      'netease-cloud-music-library'
    ],
    [
      'QQ Music',
      'Sign in with QQ, WeChat, or QQ Music QR codes to browse playlists and albums, audition streams, and download best available, FLAC, or MP3.',
      'qq-music-library'
    ],
    [
      'iCloud Drive',
      'On macOS, browse iCloud folders and download cloud-only audio when you audition it or copy it locally.',
      'icloud-drive-macos-only'
    ]
  ],
  library: {
    title: 'Build a crate worth playing.',
    body: 'Start in the Filter library, then sort with smart playlists, My Tags, and the global Crate. Each playlist maps directly to a folder on disk.'
  },
  decks: {
    title: 'Find where the next track comes in.',
    body: 'EDM Detection Mode sets the tempo at 128 BPM. Beat Sync brings Electrodoodle up from 120 BPM to match. Press play or drag a waveform to follow the aligned beat grids.',
    label: 'Dual-deck waveform demo',
    note: 'Drag the waveforms or crossfader. Audio is muted.'
  },
  set: {
    title: 'Sequence the set. Shape the transitions.',
    body: 'Arrange a SET playlist, auto-order tracks, and estimate duration. For a Mixtape, shape transitions, automation, and master loudness across two main lanes plus sample and voiceover lanes.',
    link: 'Explore Mixtape and stems'
  },
  explore: 'Work with your existing library',
  integrations: [
    [
      'rekordbox',
      'Browse desktop and USB playlists, merge dual USB libraries, import recordings, and write analysis back.',
      'rekordbox-desktop-and-usb-library-integration'
    ],
    [
      'Engine DJ',
      'Browse and edit desktop playlists, write tracks into a dedicated folder, and work with Denon/Engine USB drives.',
      'engine-dj-desktop-and-usb-library-integration'
    ],
    [
      'Serato',
      'Browse and edit crates, and write selected tracks into your Serato library.',
      'serato-library-integration'
    ],
    [
      'Traktor',
      'Read native beat grids, reorder playlists, and write tracks into Traktor.',
      'traktor-library-integration'
    ]
  ],
  all: 'All features and usage notes',
  finale: 'Your next set starts here.',
  support: 'Windows 10 or later (x64) · macOS 12 or later',
  win: 'Download for Windows',
  mac: 'Download for macOS',
  or: 'or',
  license: 'Source available · Noncommercial license',
  appearance: ['Switch to dark mode', 'Switch to light mode'],
  features: '/en/features',
  mixAnchor: 'mixtape-and-stem-workflow'
}
