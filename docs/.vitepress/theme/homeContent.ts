export const zhHome = {
  nav: {
    energy: '能量分析',
    order: '自动排歌',
    library: '选曲与试混',
    features: '完整功能',
    download: '下载'
  },
  appearance: ['切换到深色', '切换到浅色'],
  intro: '为 DJ 打造的曲库管理与混音工作站',
  libraryAlt:
    'Track Studio 双轨横推主界面，三频与联结面板已展开，两首歌在 128 BPM 下对齐，下方为曲库',
  compatible: '可接入的 DJ 曲库',
  sources: [
    ['rekordbox', 'rekordbox-本机与-u-盘曲库集成'],
    ['Engine DJ', 'engine-dj-本机与-u-盘曲库集成'],
    ['Serato', 'serato-曲库集成'],
    ['Traktor', 'traktor-曲库集成']
  ],
  energy: {
    label: '能量分析',
    title: '同样是 128 BPM，',
    question: '哪首更推？',
    body: '两首歌同为 B♭ 小调，Drop 冲击都是 86。从《I Want Your Soul》接到《Tell Me What You Want》，v19 的律动评分从 33 升到 69，持续推动力也更强。面板截图保留了 v18 的评分。',
    driving: '持续推动力',
    curve: '整首歌的能量变化',
    alt: '并排对比两首示例曲的能量面板，查看舞池能量、律动、持续推动力和段落动态',
    more: '了解能量与段落分析',
    anchor: '能量与段落分析'
  },
  order: {
    label: '自动排歌',
    title: '让整场 SET 逐渐升温',
    body: '选「渐强」和「速度与能量优先」，看看这三首歌怎么接。从《I Want Your Soul》排到《Low Rider》，速度只快了 1 BPM。试听相邻两首歌的交接，确认鼓点和低音能接得上。',
    lock: '想从《I Want Your Soul》开场？勾选「锁定开场曲」。压轴曲也能单独锁定。已经试混好的几首歌可以锁成一组，排歌时一起移动。',
    modes: ['平稳', '渐强', '渐弱', '冲顶', '波浪'],
    alt: '自动排歌的渐强预览，三首曲目按持续推动力 77、84、92 排列，速度从 128 到 129 BPM',
    more: '查看 SET 编排方法',
    anchor: 'set-编排与演出前检查'
  },
  bridge: {
    label: '智能搭桥',
    title: '两首必放曲怎么接？',
    body: '《Night Signal》是 122 BPM，《First Light》是 130 BPM。选中这两首歌，用「智能搭桥」从当前 SET 或精选库里找一首过桥曲。',
    preview:
      '这次挑出的是 126 BPM 的《Neon Lines》。有备选时，点双箭头就能换一首。确认应用后，新歌才会加入 SET。',
    more: '了解智能搭桥',
    alt: '智能搭桥预览，在两首必放曲之间插入精选库里的 Neon Lines，速度从 122 经 126 升至 130 BPM'
  },
  library: {
    title: '把散在各处的歌攒成一场',
    body: '从本地歌单、DJ 曲库和 U 盘把候选曲拖进暂存箱。给新歌标上「暖场」或「高能推进」，智能歌单就能按标签、速度和调性把它们挑出来。',
    alt: '筛选库中的曲目波形、自定义标签和 Hot Cue 标记'
  },
  decks: {
    title: '临场换方向，找下一首',
    body: '想让舞池缓一缓？用「找下一首」在当前歌单里挑能量更低、调性合适的歌，隐藏今晚放过的曲目。点 Hot Cue 试听，再用双轨同步节拍，试一次过渡。',
    alt: '双轨横推的高、中、低频按钮、联结开关和同步波形'
  },
  mix: {
    detail:
      '在双轨上试好接法，再到时间线上编排整套混音。把两首歌叠上 16 小节，画出音量和低频曲线，决定在哪一拍换掉贝斯。',
    video: '视频导出',
    alt: 'Mixtape Studio 中两首歌的 16 小节过渡、音量和低频曲线以及采样轨',
    title: '让下一首慢慢提速',
    body: '在主控速度轨上画一段线性加速，或只给这次转场解除同步。工程里修正过的拍格不会改动曲库里的原版。'
  },
  transition: {
    title: '两首歌的低频打架了？',
    body: '转场体检能找出贝斯重叠、人声冲突的位置。试试低频交换，或从 19 套转场预设里换一种接法。'
  },
  stem: {
    label: 'Stem 分轨',
    title: '留下人声，换一套鼓',
    body: '把一首歌拆成人声、鼓组、贝斯和其他伴奏，逐轨试听。在 Mixtape 里试试把上一首的人声多留几拍，让下一首的鼓组提前进来。',
    export: '想接着做自己的 Edit？单独导出 WAV 分轨，或把整套混音导成 Ableton Live 工程。',
    alt: 'Disco Medusae 在 Stem 工作台中的四条分轨波形、独听和 WAV 导出选项',
    more: '了解分轨与混音导出',
    anchor: 'mixtape-与-stem-工作流'
  },
  harmony: {
    title: '换首歌，怎么接更顺？',
    alt: '调性轮选中 2A、3A、4A 和 3B，同时显示 Camelot 编号和传统调名'
  },
  collection: {
    title: '收歌与整理',
    lead: '下次打开歌单，\n新歌已经在里面',
    body: '给精选库设三条规则。最近 30 天加入，124 到 128 BPM，综合能量至少 70。把它存成智能歌单，每次选歌都能看到符合条件的新面孔。',
    note: '想再挑细一点？加上自己的「暖场」标签，或排除不想放的风格。常用的排序和显示列也能单独保存。',
    more: '设置智能歌单',
    alt: '智能歌单「最近入库 · 高能候选」按 124 到 128 BPM、综合能量至少 70、近 30 天筛选'
  },
  quality: {
    title: '同一首歌，留哪一版？',
    alt: 'Test24.flac 的频谱与音质检测，软件把填充到 24 位的样本标成可疑',
    more: '查看歌单去重指南'
  },
  gig: {
    title: '演出准备',
    lead: '朋友发来一串歌名，\n直接贴成 SET',
    body: '每行一首，连着序号一起贴。Track Studio 会去筛选库和精选库里找本地文件，按原来的顺序排好。',
    note: '这份歌单有五首，四首直接匹配。第四首写着 Club Mix，库里只有别的版本，等你确认才会加进去。',
    more: '了解歌单匹配',
    alt: '粘贴五首歌创建 Midnight Disco SET，自动匹配四首，第四首 Club Mix 等待确认'
  },
  drives: {
    title: '带上 U 盘，也带回昨晚的现场',
    body: '在 rekordbox 和 Engine DJ 演出盘上试听、调整曲序，修改 Cue、Loop 和拍格。想把一整张 rekordbox U 盘歌单带回电脑？用它新建 SET，或追加到已有的 SET。',
    more: '从 rekordbox U 盘导入歌单',
    alt: '演出盘上的曲目列表，显示预览波形、曲名、艺人、BPM 和调性',
    libraries: '接着用熟悉的 DJ 曲库'
  },
  video: {
    title: '给整套混音配上画面',
    body: '给长视频选 16∶9，发竖屏选 9∶16。放上自己的海报和署名，选动态频谱或波形，导出带曲目字幕的 1080p MP4。',
    note: '下一首进来前 15 秒，画面会按设置显示倒计时。发布时附上 YouTube 或 SoundCloud 章节时间表，听众想找哪首就跳到哪首。',
    more: '查看视频与音频导出选项',
    alt: 'Midnight Disco 视频导出预览，横屏动态频谱、霓虹紫配色和切歌倒计时'
  },
  all: '查看完整功能指南',
  download: '下载 Track Studio',
  support: 'Windows 10 及以上版本（x64）或 macOS 12 及以上版本',
  release: '发行记录',
  dedup: '歌单去重指南',
  usb: '导入 U 盘歌单',
  license: '非商业许可'
}

export const enHome: typeof zhHome = {
  nav: {
    energy: 'Energy',
    order: 'Auto-order',
    library: 'Decks',
    features: 'All features',
    download: 'Download'
  },
  appearance: ['Switch to dark mode', 'Switch to light mode'],
  intro: 'A workspace for DJ library prep and mixing',
  libraryAlt:
    'Track Studio with the three-band and Link controls visible, two decks synced at 128 BPM and the library below',
  compatible: 'Works with',
  sources: [
    ['rekordbox', 'rekordbox-desktop-and-usb-library-integration'],
    ['Engine DJ', 'engine-dj-desktop-and-usb-library-integration'],
    ['Serato', 'serato-library-integration'],
    ['Traktor', 'traktor-library-integration']
  ],
  energy: {
    label: 'Energy analysis',
    title: 'Both at 128 BPM.',
    question: 'Which has more drive?',
    body: 'Both tracks are in B♭ minor and score 86 for Drop Impact. Mix from I Want Your Soul into Tell Me What You Want and the v19 groove score jumps from 33 to 69, with more sustained drive. The panel screenshots show v18 scores.',
    driving: 'Driving score',
    curve: 'Energy over the track',
    alt: 'Two energy panel screenshots comparing dancefloor energy, groove, drive and dynamics',
    more: 'Explore energy and phrase analysis',
    anchor: 'energy-and-phrase-analysis'
  },
  order: {
    label: 'Auto-order tracks',
    title: 'Build up the room',
    body: 'Open with I Want Your Soul. Choose Build and prioritize BPM and energy. By Low Rider the tempo has climbed just 1 BPM. Listen to how the drums and bass carry through each transition.',
    lock: 'Choose Lock opener to keep that first track in place. You can pin the closer too. If a run of tracks already works, lock them together so they move as a block.',
    modes: ['Steady', 'Build', 'Wind down', 'Peak', 'Wave'],
    alt: 'Auto-order preview with three tracks moving from 128 to 129 BPM and driving scores of 77, 84 and 92',
    more: 'Explore SET planning',
    anchor: 'set-planning-and-pre-gig-checks'
  },
  bridge: {
    label: 'Bridge tracks',
    title: 'What goes between two must-plays?',
    body: 'Night Signal plays at 122 BPM and First Light at 130. Select both and click Bridge tracks to search this SET or your Curated library.',
    preview:
      'At 126 BPM, Neon Lines lands halfway between them. Use the double arrow to try another match. New tracks join your SET only when you apply the order.',
    more: 'Find a bridge track',
    alt: 'Bridge preview with Neon Lines at 126 BPM between two must-plays at 122 and 130 BPM'
  },
  library: {
    title: 'Pull a set together',
    body: 'Gather tracks from local playlists, DJ libraries and USB drives in the Crate. Tag new finds for warm-up or peak time and let smart playlists sort by tag, tempo and key.',
    alt: 'Track waveforms, custom tags and Hot Cues in the Filter library'
  },
  decks: {
    title: 'Hear what fits next',
    body: 'Give the floor a breather. Filter the current playlist by energy and key in Find Next Track, hide songs you’ve played, then audition a Hot Cue. Sync the decks and try the blend.',
    alt: 'High, mid and low band controls, the Link button and aligned waveforms on both decks'
  },
  mix: {
    detail:
      'Try a blend on two decks, then shape the full mix on the timeline. Overlap the tracks for 16 bars and draw volume and EQ curves to swap basslines on the beat you choose.',
    video: 'Video export',
    alt: 'Mixtape Studio showing a 16-bar transition, volume and low EQ curves, and a sample lane',
    title: 'Ease into a faster track',
    body: 'Draw a linear ramp on the master tempo lane or release sync for one transition. Grid edits in the project leave your library grids intact.'
  },
  transition: {
    title: 'Catch a crowded transition',
    body: 'Two basslines competing, or vocals singing over each other? Run a transition check to find the clash. Try a bass swap or pick a different blend from 19 transition presets.'
  },
  stem: {
    label: 'Stem separation',
    title: 'Keep the vocal. Swap the drums.',
    body: 'Split a track into vocals, drums, bass and other instruments. Solo each part, then hold on to the outgoing vocal in Mixtape as you bring in the new drums.',
    export:
      'Making your own edit? Export stems as individual WAVs or send the full mix to Ableton Live as a project.',
    alt: 'Disco Medusae in the Stem workspace with four waveforms, solo controls and WAV export',
    more: 'Explore stems and mix exports',
    anchor: 'mixtape-and-stem-workflow'
  },
  harmony: {
    title: 'Which key fits next?',
    alt: 'Key wheel with 2A, 3A, 4A and 3B selected, showing both Camelot codes and traditional keys'
  },
  collection: {
    title: 'Library prep',
    lead: 'New finds, already sorted',
    body: 'Try three rules for your Curated library. Added in the last 30 days, 124 to 128 BPM, overall energy of at least 70. Save a smart playlist and fresh picks will be there next time.',
    note: 'Narrow the list with a warm-up tag or exclude a genre. Keep a separate sort order and column layout for each smart playlist.',
    more: 'Set up a smart playlist',
    alt: 'Smart playlist for tracks at 124–128 BPM, overall energy of at least 70 and added in the last 30 days'
  },
  quality: {
    title: 'Which copy should you keep?',
    alt: 'Spectrum and audio quality report flagging a padded 24-bit test file',
    more: 'Read the deduplication guide'
  },
  gig: {
    title: 'Gig prep',
    lead: 'Paste a tracklist. Get a SET.',
    body: 'Paste a list from a friend, one song per line, numbers and all. Track Studio looks up local files in your Filter and Curated libraries and keeps the running order.',
    note: 'Four of these five titles matched. Track four calls for a Club Mix. The library has a different version, so you decide whether to use it.',
    more: 'How matching works',
    alt: 'Pasted Midnight Disco tracklist with four exact matches and one Club Mix awaiting review'
  },
  drives: {
    title: 'Bring last night back on USB',
    body: 'Audition tracks, reorder playlists and edit cues, loops and grids on rekordbox and Engine DJ drives. Back home, turn a rekordbox USB playlist into a new SET or add it to one you’re already planning.',
    more: 'Import a rekordbox USB playlist',
    alt: 'USB library track list with waveform previews, titles, artists, BPM and keys',
    libraries: 'Keep working in your DJ library'
  },
  video: {
    title: 'Put your mix on screen',
    body: 'Choose 16:9 for a full-length set or 9:16 for a vertical post. Add your own poster and signature, pick a spectrum or waveform and export a 1080p MP4 with track titles.',
    note: 'Show a countdown 15 seconds before the next track. Include YouTube or SoundCloud chapter timestamps so listeners can jump straight to a favorite.',
    more: 'Explore video and audio exports',
    alt: 'Midnight Disco export preview with a landscape spectrum, neon purple theme and next track countdown'
  },
  all: 'Explore the full feature guide',
  download: 'Download Track Studio',
  support: 'For Windows 10 or later (x64) and macOS 12 or later',
  release: 'Release notes',
  dedup: 'Playlist deduplication',
  usb: 'Import a USB playlist',
  license: 'Noncommercial license'
}
