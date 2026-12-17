// Each note links directly to the matching passage in both editions of the feature guide.
export type PracticeNote = {
  anchor: string | [zh: string, en: string]
  zh: [title: string, text: string]
  en: [title: string, text: string]
}

export const practiceNotes = {
  harmony: [
    {
      anchor: 'key-wheel',
      zh: [
        '圈出相邻调性',
        '试试前面两首歌的调性，B♭ 小调对应 3A。保留 3A，加上 2A、4A 和 3B。双轨里也能跟着 Master 轨只看兼容调性。'
      ],
      en: [
        'Pick neighboring keys',
        'Both B♭ minor tracks above sit at 3A. Keep 3A and add 2A, 4A and 3B. On two decks, filter by compatibility with the master deck.'
      ]
    },
    {
      anchor: 'pitch-preview',
      zh: [
        '差半音，先听再决定',
        '上下最多移调 12 个半音，按住对比原调。原调和新调并排显示，试听不改文件。'
      ],
      en: [
        'Try a semitone up or down',
        'Shift by up to 12 semitones either way. Hold to compare with the original and see both keys without changing the file.'
      ]
    },
    {
      anchor: 'record-decks',
      zh: [
        '把这次试混录下来',
        '用耳机单独监听，录下双轨输出的 WAV。回听时能听到推子怎么走，监听用的节拍器不会录进去。'
      ],
      en: [
        'Record the blend',
        'Cue in your headphones and record the deck output to WAV. Listen back to the fader moves without the metronome in your mix.'
      ]
    }
  ],
  discovery: [
    {
      anchor: ['网易云曲库', 'netease-cloud-music-library'],
      zh: [
        '网易云音乐',
        '把收藏的歌单和专辑带进侧栏。先试听，复制到本地库时再下载，还能按指纹跳过已有的歌。'
      ],
      en: [
        'NetEase Cloud Music',
        'Browse saved playlists and albums in the sidebar. Preview first, then download on copy and skip recordings you already have.'
      ]
    },
    {
      anchor: ['qq-音乐曲库', 'qq-music-library'],
      zh: [
        'QQ 音乐',
        '从「我喜欢」里挑歌，先把还没下载的曲目放进 SET 占位。等文件补齐，再做演出前检查。'
      ],
      en: [
        'QQ Music',
        'Reserve spots in a SET for tracks from your likes, even before they finish downloading. Run a file check once they’re local.'
      ]
    },
    {
      anchor: ['icloud-drive-仅-macos', 'icloud-drive-macos-only'],
      zh: [
        'iCloud Drive',
        '在 Mac 上试听云端文件，把要放的歌复制到本地歌单。演出结束后可移除已上传文件的本地下载。'
      ],
      en: [
        'iCloud Drive',
        'On Mac, audition cloud files and copy your picks into local playlists. Free up space later by removing local downloads of uploaded files.'
      ]
    }
  ],
  organize: [
    {
      anchor: 'related-tracks',
      zh: [
        '顺着一首好歌继续挖',
        '查找相似歌曲，屏蔽不想再看到的推荐。也能直接按艺人、歌名或专辑去 Spotify 搜。'
      ],
      en: [
        'Dig from a track you love',
        'Look for similar tracks and hide suggestions you’ve ruled out. Search Spotify by artist, song or album.'
      ]
    },
    {
      anchor: 'file-tags',
      zh: [
        '从文件名找回曲名',
        '一批文件只剩「艺人 - 歌名」？从文件名提取这两项，先检查预览，再批量写回。'
      ],
      en: [
        'Recover titles from filenames',
        'When only “Artist - Title” remains, extract both fields from the filename and review the batch before writing tags.'
      ]
    },
    {
      anchor: 'metadata-review',
      zh: [
        '别把 Extended 补成 Radio Edit',
        '补标签遇到版本不一致时，逐首核对候选封面、时长和字段差异，再决定用哪一版。'
      ],
      en: [
        'Keep edits straight',
        'If an extended mix comes back as a radio edit, compare artwork, duration and proposed tag changes before accepting it.'
      ]
    },
    {
      anchor: 'my-tags',
      zh: [
        '沿用自己的分类习惯',
        '导入 rekordbox 的「我的标签」，或从备注提取 #暖场 一类的标签。给常用标签分配字母键，边听边标。'
      ],
      en: [
        'Keep your tagging habits',
        'Import My Tags from rekordbox or pull hashtags like #warmup out of comments. Assign letter keys to tag tracks as you listen.'
      ]
    },
    {
      anchor: 'two-playlists',
      zh: [
        '左右对照两个歌单',
        '左边放原歌单，右边挑今晚的歌。两边各自保留滚动位置和选区，还能看选中曲目一共多长。'
      ],
      en: [
        'Put two playlists side by side',
        'Keep your source playlist on the left and tonight’s picks on the right. Each side remembers its position, selection and total selected time.'
      ]
    },
    {
      anchor: 'linked-edits',
      zh: [
        '原曲和 Edit 放在一起找',
        '在筛选库和精选库里，顺着原曲找到剪辑、转码、修复跑拍和分轨导出的版本。改过文件名也能找到。'
      ],
      en: [
        'Find every edit of a track',
        'In Filter and Curated libraries, trace edits, conversions, tempo fixes and stem exports back to the original, even after renaming.'
      ]
    }
  ],
  quality: [
    {
      anchor: 'audio-quality',
      zh: [
        '先查音源',
        '这份测试文件把 16 位音频另存成了 24 位 FLAC。检测读到的有效位深仍是 16 位。频谱和位深能提示疑点，最终还得对照来源、自己听。'
      ],
      en: [
        'Check the source',
        'We saved 16-bit audio as a 24-bit FLAC. The test still measured 16 effective bits. Spectrum and bit depth flag clues. Check the source and listen before deciding.'
      ]
    },
    {
      anchor: 'cue-merge',
      zh: [
        '去重时保住两份 Cue',
        '同一首歌换了封面和文件名？按音频内容找重复，再把两份 Hot Cue 和 Memory Cue 对齐试听，逐个选要留下的点。'
      ],
      en: [
        'Keep cues from both copies',
        'Find identical audio under different artwork and filenames. Align and audition both sets of Hot Cues and Memory Cues, then choose which markers to keep.'
      ]
    },
    {
      anchor: 'bpm-drift',
      zh: [
        '给老歌做个稳拍版',
        '老 Disco 放着放着就跑拍？分析整首的节拍，确认目标 BPM，保存一份校正后的副本，原版留着。'
      ],
      en: [
        'Make a steady version',
        'Old disco record drifting out of time? Analyze the beats, confirm the target tempo and save a corrected copy alongside the original.'
      ]
    },
    {
      anchor: 'track-edits',
      zh: [
        '给进歌多留八小节',
        '复制一段干净的鼓点接到前面。选一个参考 Cue，把其余 Cue 和 Loop 按同样的时间差一起平移。'
      ],
      en: [
        'Give yourself eight more bars',
        'Copy a clean drum passage to the intro. Pick a reference cue and shift the other cues and loops by the same offset.'
      ]
    }
  ],
  gig: [
    {
      anchor: 'set-duration',
      zh: ['还差几分钟？', '用 Hot Cue 指定每首歌的起止位置，按曲序估算整套 SET 的时长。'],
      en: [
        'How much time is left?',
        'Mark start and end points with Hot Cues to estimate the playing time of the full SET in order.'
      ]
    },
    {
      anchor: 'set-lookup',
      zh: [
        '这首编进过哪套 SET？',
        '从本地或 DJ 曲库右键反查这首歌编进过哪些 SET，还能看到它排在第几首。'
      ],
      en: [
        'Where did this track fit?',
        'Right-click a track in a local or DJ library to find which SET playlists include it and its position in each one.'
      ]
    },
    {
      anchor: 'pre-gig',
      zh: [
        '出门前查完整套文件',
        '逐首完整解码。哪首没下载、哪个路径失效、文件大约在哪一秒解码出错，都能提前查。'
      ],
      en: [
        'Check every file before leaving',
        'Decode each track end to end. Catch missing downloads, broken paths and the approximate second a file fails.'
      ]
    },
    {
      anchor: 'set-sync',
      zh: [
        '回到演出电脑接着排',
        '同步 SET 的音频、曲序、拍格和锁定组合。如果只有 Hot Cue 冲突，可以按 A 到 H 逐个槽位选择。'
      ],
      en: [
        'Pick up on the gig laptop',
        'Sync audio, order, grids and locked groups. When only Hot Cues conflict, pick which version to keep for each slot from A to H.'
      ]
    },
    {
      anchor: 'set-pack',
      zh: [
        '没网也能带走',
        '导出 .frkbset 离线包，把音频、波形、分析结果和锁定组合一起交给另一台装有 Track Studio 的电脑。'
      ],
      en: [
        'Take an offline copy',
        'Pack audio, waveforms, analysis and locked groups into a .frkbset folder for another computer running Track Studio.'
      ]
    },
    {
      anchor: 'set-export',
      zh: [
        '给搭档一份普通歌单',
        '导出文件夹时给歌曲加上曲序编号，同时生成 M3U8。对方按文件名排序也能看懂整套顺序。'
      ],
      en: [
        'Hand off a simple playlist',
        'Export a folder with numbered audio files and an M3U8 playlist. Sorting by filename keeps the running order intact.'
      ]
    }
  ],
  libraries: [
    {
      anchor: 'rekordbox-local',
      zh: [
        'rekordbox',
        '直接打开本机歌单，省去手动导 XML。写入歌单时可以把「我的标签」一起带过去。'
      ],
      en: [
        'rekordbox',
        'Open local playlists without an XML export. Bring My Tags along when writing tracks to a playlist.'
      ]
    },
    {
      anchor: 'engine-local',
      zh: [
        'Engine DJ',
        '写入歌单时可以附上概览波形、拍格、BPM、Hot Cue 和 Loop。单独存放音乐副本，原文件移动后也能用。'
      ],
      en: [
        'Engine DJ',
        'Include overview waveforms, grids, BPM, Hot Cues and loops. Keep separate copies so moving the originals won’t break playback.'
      ]
    },
    {
      anchor: 'serato-local',
      zh: [
        'Serato',
        '浏览 Crate，带着原有波形和 Cue 试听。挑好的曲目可以写回 Serato 歌单，按需保留独立副本。'
      ],
      en: [
        'Serato',
        'Browse crates and audition with the existing waveforms and cues. Write your picks to Serato with separate audio copies when needed.'
      ]
    },
    {
      anchor: 'traktor-local',
      zh: [
        'Traktor',
        '沿着原生拍格、Cue 和 Loop 试听，已有的 Stripe 波形也能看。整理好再把选曲写回歌单。'
      ],
      en: [
        'Traktor',
        'Audition with native beatgrids, cues, loops and available Stripe waveforms. Write selected tracks to a playlist when you’re done.'
      ]
    }
  ],
  drive: [
    {
      anchor: 'usb-merge',
      zh: [
        '两套 U 盘曲库，先比再合',
        '对比同一只 rekordbox U 盘里的 Device Library 和 OneLibrary。找出独有曲目和冲突，确认后再合并。'
      ],
      en: [
        'Compare before merging',
        'See what differs between Device Library and OneLibrary on one rekordbox drive. Review unique tracks and conflicts before merging.'
      ]
    },
    {
      anchor: 'usb-history',
      zh: [
        '找回昨晚临时接的那一段',
        '从 rekordbox 或 Engine DJ U 盘打开演出历史，把当晚可用的曲目按播放顺序连同 Cue 加进 SET。'
      ],
      en: [
        'Recover a spontaneous blend',
        'Open your history on a rekordbox or Engine DJ drive and bring the available tracks into a SET in play order, cues included.'
      ]
    },
    {
      anchor: 'usb-recording',
      zh: [
        '直接回听现场录音',
        '在 rekordbox U 盘的「录音」里搜索和试听 PIONEER REC 下的 WAV，把想保留的场次导入录音库。'
      ],
      en: [
        'Listen back to the room',
        'Search and preview WAV recordings from PIONEER REC on a rekordbox drive. Save the nights you want in the recording library.'
      ]
    }
  ],
  studio: [
    {
      anchor: 'project-import',
      zh: [
        '接着现成歌单做',
        '从 M3U、M3U8、rekordbox XML 或 Traktor NML 新建工程。源歌单里有拍格或 Cue 时，编排可以从这些标记开始。'
      ],
      en: [
        'Start with a playlist',
        'Create a project from M3U, M3U8, rekordbox XML or Traktor NML. Use existing grids and cues where the source includes them.'
      ]
    },
    {
      anchor: 'harmonize',
      zh: [
        '换一种能量走向试听',
        '在 Harmonize 里对比不同方案的 BPM 和能量曲线。先试听候选曲的 Drop，再决定要不要接上。'
      ],
      en: [
        'Compare energy arcs',
        'Compare BPM and energy curves in Harmonize. Audition a suggested drop before adding the next track.'
      ]
    },
    {
      anchor: 'transitions',
      zh: [
        '跨风格切歌',
        '两首歌的 BPM 相差 10% 以上时，可以解除同步，用两小节黑胶刹车或倒转回声，接回下一首的原速。'
      ],
      en: [
        'Bridge a big tempo gap',
        'When tempos differ by at least 10%, release sync and try a two-bar vinyl brake or reverse echo into the next track at its native tempo.'
      ]
    },
    {
      anchor: 'mix-fx',
      zh: [
        '把效果落在那一拍',
        '从 53 种 DJ 效果里挑 Slip Roll、Spinback 或 Scratch，画出效果变化。曲目、采样和母带上也能挂立体声 VST3 插件。'
      ],
      en: [
        'Land an effect on the beat',
        'Choose from 53 DJ effects including Slip Roll, Spinback and Scratch. Draw automation or load stereo VST3 plug-ins on tracks, samples and the master.'
      ]
    },
    {
      anchor: 'voiceover',
      zh: [
        '录一期电台节目',
        '用独立口播轨录开场白，讲话时自动压低背景音乐。台标和鼓点可以分开放在最多 10 条采样轨上。'
      ],
      en: [
        'Record a radio show',
        'Record your intro on a voiceover lane and let the music duck under your voice. Layer station IDs and drum hits on up to ten sample lanes.'
      ]
    },
    {
      anchor: 'mix-fx',
      zh: [
        '给现场和线上各做一版',
        '在 Club 和 Streaming 母带预设之间切换。对比处理前后，检查响度、峰值和削波，再分别导出。'
      ],
      en: [
        'Master for the club and the stream',
        'Switch between Club and Streaming master presets. Compare against bypass and check loudness, peaks and clipping before exporting each version.'
      ]
    }
  ],
  deliver: [
    {
      anchor: 'audio-buses',
      zh: [
        '连续混音或逐首切分',
        '导出 WAV、FLAC 或 320 kbps MP3，也能按曲目切成无缝衔接的独立文件。'
      ],
      en: [
        'One mix or separate tracks',
        'Render WAV, FLAC or 320 kbps MP3, or split the mix into gapless tracks.'
      ]
    },
    {
      anchor: 'project-export',
      zh: [
        '回到熟悉的 DJ 软件',
        '把曲序导成 rekordbox XML、Traktor NML、Serato Crate，或直接写入本机 Engine DJ 曲库。'
      ],
      en: [
        'Take it to the booth',
        'Export rekordbox XML, Traktor NML or a Serato crate, or write directly to the local Engine DJ library.'
      ]
    },
    {
      anchor: 'project-export',
      zh: [
        '交给搭档继续改',
        '把工程和音频打成 .frkbmix 便携包。搭档打开后可按需重算 Stem，省去来回核对音频路径。'
      ],
      en: [
        'Pass it to another DJ',
        'Pack the project and audio into a .frkbmix archive. Your collaborator can rebuild stems as needed without tracking down the original files.'
      ]
    }
  ]
} satisfies Record<string, PracticeNote[]>
