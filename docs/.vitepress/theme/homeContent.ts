export const zhHome = {
  nav: ['演出准备', '完整功能', '下载'],
  title: ['挑好歌。', '接好下一首。'],
  intro: '在 Track Studio 里筛选曲库，用双轨试混，再把选好的歌排成下一场 DJ SET。',
  original: '查看原图',
  heroAlt: [
    'Track Studio 双轨工作区，上轨为主轨，下轨已开启 Beat Sync，两轨的拍线在 128 BPM 下对齐',
    'Mixtape 四轨时间线，四首曲目依次交叠，下方显示自动化参数'
  ],
  steps: ['筛选曲库', '双轨试听', '编排曲序'],
  dedup: {
    title: '文件名改过，这首歌还重复吗？',
    body: '同一份音频可能散在几个歌单里，封面和标签也各不相同。给歌单做指纹去重，可以按音频内容找出多余副本。',
    notes: [
      [
        '两种比对方式',
        '想识别换过标签的副本时选音频内容哈希。只想找完全相同的文件时选整文件哈希。'
      ],
      ['移除后还能找回', '完成后可查看扫描数和移除数。移除的曲目进入回收站，可以恢复到原歌单。']
    ],
    caption: 'Dance Selections 歌单 · 添加一份副本后，查看桌面版的去重结果'
  },
  deckNotes: [
    [
      '检查节拍网格',
      '放大鼓点看它是否落在网格线上。遇到速度漂移的录音，可以确认目标 BPM，将校正结果另存为副本。'
    ],
    [
      '标记进出点',
      '每轨有 8 个 Hot Cue 槽位，也可以设置 Memory Cue 和 Loop。打开量化，让操作吸附到拍点。'
    ],
    ['留下试混', '用交叉推子和三段 EQ 试过渡。满意时把双轨输出录成 WAV，成品进入独立录音库。']
  ],
  mixNotes: [
    [
      '带去演出',
      '把 SET 导出为文件夹，按曲序给文件名加上 01、02 等前缀，在播放器里也能照顺序播放。'
    ],
    [
      '发布连续混音',
      '时间线支持两轨和四轨，可按每首曲目实际开始出声的位置生成章节文本，编辑后直接复制。'
    ]
  ],
  stem: {
    title: '只想留下人声，或单独拿出鼓组？',
    body: '在单曲的 Stem 工作台里，把一首歌分成人声、鼓组、贝斯和其他伴奏四轨。准备过渡时，可以逐轨试听，再决定哪些声部要用。',
    notes: [
      ['导出分轨', '选好声部后导出 WAV，在其他制作软件中继续编辑。'],
      ['在 Mixtape 里复用', '分离结果会缓存在本机。基础模型与超高质量模型按需下载。']
    ],
    caption: '《Disco Medusae》实测分轨 · 鼓和贝斯清晰，人声轨接近静音'
  },
  usb: {
    title: '插上演出 U 盘，看见原来的歌单。',
    body: '直接展开 rekordbox 本机库或 U 盘的目录树，查看曲序、波形与标记。Device Library 和 OneLibrary 都能读取。',
    notes: [
      ['从设备挑歌', '把 U 盘曲目复制到本地库时，Hot Cue、Memory Cue 和 Loop 会一起保留。'],
      [
        '整理设备歌单',
        '关闭 rekordbox 后，可以调整 U 盘曲序、增删曲目或编辑 Cue 和网格。外部曲目的自动分析结果保存在 Track Studio。'
      ]
    ],
    caption: 'rekordbox U 盘示例 · Dance Selections 曲目列表'
  },
  cloudTitle: '换一台电脑，接着准备。',
  cloud: [
    [
      '精选库同步',
      '同步精选库的歌单树和音频。第一次连接时可以合并两边的内容，也可以选择以本地或云端为准。',
      '搜索、发现与同步'
    ],
    [
      '网易云曲库',
      '扫码后从侧栏浏览喜欢的音乐、创建和收藏的歌单。复制到本地时可先比对指纹，跳过已有曲目。',
      '网易云曲库'
    ],
    [
      'iCloud Drive',
      '在 macOS 侧栏浏览 iCloud 文件夹。仅存于云端的音频会在试听或复制时按需下载。',
      'icloud-drive-仅-macos'
    ]
  ],
  library: {
    title: '把想放的歌，留在精选库。',
    body: '新歌先放进筛选库。对照波形、BPM 和调性，把合适的移入精选库。软件里的歌单，对应的就是磁盘上的文件夹。'
  },
  decks: {
    title: '这两首歌，接得上吗？',
    body: '上轨《EDM Detection Mode》以 128 BPM 播放。下轨《Electrodoodle》原速为 120 BPM，开启 Beat Sync 后跟随上轨。点播放或拖动波形，观察两轨对齐的拍线。',
    label: '双轨横推 · 波形演示',
    note: '可拖动波形和交叉推子，演示为静音'
  },
  set: {
    title: '排好曲序，再把过渡做细。',
    body: '用 SET 歌单安排出场顺序、估算演出时长。制作 Mixtape 时，把选好的歌拖进时间线，调整重叠、增益和 Loop，再导出混音。',
    link: '查看 Mixtape 与 Stem 功能'
  },
  explore: '接入你已有的曲库',
  integrations: [
    [
      'rekordbox',
      '读取本机与 U 盘歌单，复制曲目时保留 Cue 和 Loop。',
      'rekordbox-本机与-u-盘曲库集成'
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
  title: ['Build your crate.', 'Mix your set.'],
  intro:
    'Track Studio is a workspace for DJs. Pick your tracks, try transitions on two decks, and put your next set in order.',
  original: 'View full image',
  heroAlt: [
    'Track Studio with the top deck set to master and the lower deck beat-synced at 128 BPM. The aligned grids sit above the Filter library.',
    'Four overlapping tracks in the Mixtape timeline with their automation lanes below'
  ],
  steps: ['Curate', 'Compare decks', 'Arrange'],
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
        'Review the scanned and removed counts. Removed tracks go to the recycle bin, where you can restore them to the original playlist.'
      ]
    ],
    caption:
      'Dance Selections · Confirm to see the desktop result for a playlist with one extra copy'
  },
  deckNotes: [
    [
      'Check the beat grid',
      'Zoom in on a kick and check it against the grid. For a drifting recording, confirm the target BPM and save a corrected copy.'
    ],
    [
      'Mark the transition',
      'Each deck has eight Hot Cue slots, plus Memory Cues and loops. Enable Quantize to snap your moves to the grid.'
    ],
    [
      'Keep a rehearsal take',
      'Work the crossfader and three-band EQ. Record the output as WAV in a separate recording library.'
    ]
  ],
  mixNotes: [
    [
      'Take a SET to a gig',
      'Export a folder with numbered filenames so the running order carries over to another player.'
    ],
    [
      'Publish a continuous mix',
      'Arrange two or four lanes. Generate chapter timestamps from each track’s audible start, then edit and copy the list.'
    ]
  ],
  stem: {
    title: 'Keep the vocal. Isolate the drums.',
    body: 'Open a track in the Stem workbench to separate vocals, drums, bass and other instruments. Audition individual parts before choosing what to bring into a transition.',
    notes: [
      ['Export stems', 'Save the parts you need as WAV files for editing in another application.'],
      [
        'Reuse them in Mixtape',
        'Separated stems are cached locally. Download the base or ultra-quality model when you need it.'
      ]
    ],
    caption:
      'Disco Medusae · The separated drums and bass stand out. The vocal stem is nearly silent.'
  },
  usb: {
    title: 'Plug in the USB. Open your playlists.',
    body: 'Browse the rekordbox desktop library or the folders on a USB drive with track order, waveforms and markers intact. Both Device Library and OneLibrary are supported.',
    notes: [
      [
        'Bring tracks into your library',
        'Hot Cues, Memory Cues and loops come along when you copy a track into a local crate.'
      ],
      [
        'Edit a device playlist',
        'Close rekordbox to reorder tracks, add or remove songs, or edit cues and grids on USB. Automatic track analysis stays in Track Studio.'
      ]
    ],
    caption: 'Example rekordbox USB library · Dance Selections track list'
  },
  cloudTitle: 'Pick up on another computer.',
  cloud: [
    [
      'Curated library sync',
      'Sync your playlists and audio files. On first connection, merge both libraries or choose the local or cloud copy.',
      'search-discovery-and-sync'
    ],
    [
      'NetEase Cloud Music',
      'Browse liked tracks and saved playlists from the sidebar. Check fingerprints when importing to skip existing tracks.',
      'netease-cloud-music-library'
    ],
    [
      'iCloud Drive',
      'On macOS, browse iCloud folders and download cloud-only audio when you audition it or copy it locally.',
      'icloud-drive-macos-only'
    ]
  ],
  library: {
    title: 'Build a crate worth playing.',
    body: 'Start in the Filter library. Compare waveforms, BPM and key, then move your picks into Curated. Each playlist maps to a folder on disk.'
  },
  decks: {
    title: 'Find where the next track comes in.',
    body: 'EDM Detection Mode sets the tempo at 128 BPM. Beat Sync brings Electrodoodle up from 120 BPM to match. Press play or drag a waveform to follow the aligned beat grids.',
    label: 'Dual-deck waveform demo',
    note: 'Drag the waveforms or crossfader. Audio is muted.'
  },
  set: {
    title: 'Sequence the set. Shape the transitions.',
    body: 'Arrange a SET playlist and estimate its duration. For a Mixtape, drag your tracks onto the timeline, adjust overlaps, gain and loops, then export the mix.',
    link: 'Explore Mixtape and stems'
  },
  explore: 'Work with your existing library',
  integrations: [
    [
      'rekordbox',
      'Browse desktop and USB playlists. Keep cues and loops when you copy tracks.',
      'rekordbox-desktop-and-usb-library-integration'
    ],
    [
      'Serato',
      'Browse and edit crates, and write selected tracks into your Serato library.',
      'serato-library-integration'
    ],
    [
      'Traktor',
      'Read native beat grids, reorder playlists and write tracks into Traktor.',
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
