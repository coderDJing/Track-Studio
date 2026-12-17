import type { MixtapeChapterTrackInput } from './mixtapeChapterText'

export type MixtapeVideoAspect = '16:9' | '9:16'
export type MixtapeVideoVisualizer = 'waveform' | 'spectrum' | 'minimal'
export type MixtapeVideoTheme = 'cyberBlue' | 'clubGold' | 'neonPurple' | 'emerald'
export type MixtapeVideoCoverMode = 'fallback' | 'override'

export type MixtapeVideoThemeSpec = {
  id: MixtapeVideoTheme
  bg: string
  panelBg: string
  accent: string
  accentSecondary: string
  waveColors: string
  spectrumColor: string
  assAccentBgr: string
}

export const MIXTAPE_VIDEO_THEME_IDS: readonly MixtapeVideoTheme[] = [
  'cyberBlue',
  'clubGold',
  'neonPurple',
  'emerald'
]

export const MIXTAPE_VIDEO_THEMES: Record<MixtapeVideoTheme, MixtapeVideoThemeSpec> = {
  cyberBlue: {
    id: 'cyberBlue',
    bg: '#0b1020',
    panelBg: '#0f172a',
    accent: '#38bdf8',
    accentSecondary: '#818cf8',
    waveColors: '0x38bdf8|0x818cf8',
    spectrumColor: 'fiery',
    assAccentBgr: '&H00F8BD38'
  },
  clubGold: {
    id: 'clubGold',
    bg: '#14110b',
    panelBg: '#1c1710',
    accent: '#f59e0b',
    accentSecondary: '#fde047',
    waveColors: '0xf59e0b|0xfde047',
    spectrumColor: 'intensity',
    assAccentBgr: '&H000B9EF5'
  },
  neonPurple: {
    id: 'neonPurple',
    bg: '#130b1f',
    panelBg: '#1e1131',
    accent: '#c084fc',
    accentSecondary: '#f472b6',
    waveColors: '0xc084fc|0xf472b6',
    spectrumColor: 'magenta',
    assAccentBgr: '&H00FC84C0'
  },
  emerald: {
    id: 'emerald',
    bg: '#091714',
    panelBg: '#0f241f',
    accent: '#34d399',
    accentSecondary: '#22d3ee',
    waveColors: '0x34d399|0x22d3ee',
    spectrumColor: 'viridis',
    assAccentBgr: '&H0099D334'
  }
}

export function resolveVideoThemeSpec(theme?: MixtapeVideoTheme): MixtapeVideoThemeSpec {
  if (theme && Object.hasOwn(MIXTAPE_VIDEO_THEMES, theme)) {
    return MIXTAPE_VIDEO_THEMES[theme]
  }
  return MIXTAPE_VIDEO_THEMES.cyberBlue
}

export type MixtapeVideoExportSettings = {
  aspect?: MixtapeVideoAspect
  visualizer?: MixtapeVideoVisualizer
  theme?: MixtapeVideoTheme
  watermark?: string
  showCountdown?: boolean
  customCoverPath?: string
  customCoverMode?: MixtapeVideoCoverMode
}

export type MixtapeVideoCoverSegment = {
  inputIndex: number
  startSec: number
  endSec: number
}

export type MixtapeVideoOverlayOptions = {
  mixTitle: string
  totalDurationSec: number
  chapters?: readonly MixtapeChapterTrackInput[]
  aspect?: MixtapeVideoAspect
  theme?: MixtapeVideoTheme
  watermark?: string
  hasCovers?: boolean
  showCountdown?: boolean
}

export type MixtapeVideoFilterOptions = {
  assFilePath: string
  totalDurationSec: number
  audioFilters?: readonly string[]
  aspect?: MixtapeVideoAspect
  visualizer?: MixtapeVideoVisualizer
  theme?: MixtapeVideoTheme
  covers?: readonly MixtapeVideoCoverSegment[]
  fps?: number
}

export function resolveVideoDimensions(aspect: MixtapeVideoAspect = '16:9') {
  return aspect === '9:16' ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 }
}

export function formatAssTimestamp(sec: number): string {
  const safe = Number.isFinite(sec) && sec > 0 ? sec : 0
  const totalCentis = Math.round(safe * 100)
  const centis = totalCentis % 100
  const totalSec = Math.floor(totalCentis / 100)
  const seconds = totalSec % 60
  const totalMin = Math.floor(totalSec / 60)
  const minutes = totalMin % 60
  const hours = Math.floor(totalMin / 60)
  return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(centis).padStart(2, '0')}`
}

export function escapeAssText(value: string): string {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}')
    .replace(/\r?\n/g, ' ')
    .trim()
}

export function escapeFfmpegFilterPath(filePath: string): string {
  return String(filePath || '')
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/,/g, '\\,')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
}

export function buildMixtapeVideoAssSubtitles(options: MixtapeVideoOverlayOptions): string {
  const aspect: MixtapeVideoAspect = options.aspect ?? '16:9'
  const themeSpec = resolveVideoThemeSpec(options.theme)
  const { width, height } = resolveVideoDimensions(aspect)
  const portrait = aspect === '9:16'
  const sideText = !portrait && !!options.hasCovers
  const durationSec = Math.max(0.5, Number(options.totalDurationSec) || 0.5)
  const mixTitle = escapeAssText(options.mixTitle || 'Mixtape')
  const watermark = escapeAssText((options.watermark || '').slice(0, 60))
  const endStamp = formatAssTimestamp(durationSec)

  const alignMain = sideText ? 7 : 8
  const marginL = sideText ? 520 : portrait ? 80 : 120
  const marginR = portrait ? 80 : 120
  const metaY = portrait ? 870 : sideText ? 200 : 240
  const titleY = portrait ? 925 : sideText ? 255 : 300
  const artistY = portrait ? 1020 : sideText ? 355 : 400
  const titleSize = portrait ? 56 : sideText ? 58 : 68
  const artistSize = portrait ? 34 : 38

  const header = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: MixHeader,Arial,${portrait ? 30 : 34},&H00CBD5E1,&H000000FF,&H000B1020,&H00000000,-1,0,0,0,100,100,1,0,1,1,0,7,${portrait ? 80 : 120},${marginR},${portrait ? 96 : 64},1`,
    `Style: Watermark,Arial,${portrait ? 26 : 28},&H40E2E8F0,&H000000FF,&H000B1020,&H00000000,0,0,0,0,100,100,1,0,1,1,0,9,${portrait ? 80 : 120},${marginR},${portrait ? 96 : 64},1`,
    `Style: TrackMeta,Arial,${portrait ? 28 : 30},${themeSpec.assAccentBgr},&H000000FF,&H000B1020,&H00000000,-1,0,0,0,100,100,2,0,1,1,0,${alignMain},${marginL},${marginR},${metaY},1`,
    `Style: TrackTitle,Arial,${titleSize},&H00FFFFFF,&H000000FF,&H000B1020,&H80000000,-1,0,0,0,100,100,0,0,1,2,2,${alignMain},${marginL},${marginR},${titleY},1`,
    `Style: TrackArtist,Arial,${artistSize},&H00B8C4D4,&H000000FF,&H000B1020,&H00000000,0,0,0,0,100,100,0.5,0,1,1,0,${alignMain},${marginL},${marginR},${artistY},1`,
    `Style: NextTrack,Arial,${portrait ? 26 : 28},&H0094A3B8,&H000000FF,&H000B1020,&H00000000,0,0,0,0,100,100,0.5,0,1,1,0,2,${portrait ? 80 : 120},${marginR},${portrait ? 120 : 68},1`,
    `Style: NextCountdown,Arial,${portrait ? 26 : 28},${themeSpec.assAccentBgr},&H000000FF,&H000B1020,&H00000000,-1,0,0,0,100,100,0.5,0,1,1.5,0,2,${portrait ? 80 : 120},${marginR},${portrait ? 120 : 68},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    `Dialogue: 0,0:00:00.00,${endStamp},MixHeader,,0,0,0,,${mixTitle}`
  ]

  if (watermark) {
    header.push(`Dialogue: 0,0:00:00.00,${endStamp},Watermark,,0,0,0,,${watermark}`)
  }

  const validChapters = (options.chapters ?? [])
    .filter(
      (ch): ch is MixtapeChapterTrackInput & { startSec: number } =>
        typeof ch.startSec === 'number' && Number.isFinite(ch.startSec) && ch.startSec < durationSec
    )
    .map((ch) => ({
      startSec: Math.max(0, Number(ch.startSec)),
      title: escapeAssText(ch.title || 'Untitled'),
      artist: escapeAssText(ch.artist || '')
    }))
    .sort((a, b) => a.startSec - b.startSec)

  if (!validChapters.length) {
    header.push(
      `Dialogue: 1,0:00:00.00,${endStamp},TrackTitle,,0,0,0,,{\\fad(300,300)}${mixTitle}`,
      `Dialogue: 1,0:00:00.00,${endStamp},NextTrack,,0,0,0,,FRKB Track Studio · DJ Mix`
    )
    return header.join('\n') + '\n'
  }

  const total = validChapters.length
  for (let i = 0; i < total; i += 1) {
    const current = validChapters[i]
    const next = validChapters[i + 1]
    const startSec = i === 0 ? 0 : current.startSec
    const stopSec = next ? Math.max(startSec + 0.1, next.startSec) : durationSec
    const startStr = formatAssTimestamp(startSec)
    const stopStr = formatAssTimestamp(stopSec)
    const indexLabel = `TRACK ${String(i + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}`
    header.push(
      `Dialogue: 1,${startStr},${stopStr},TrackMeta,,0,0,0,,{\\fad(250,250)}${indexLabel}`,
      `Dialogue: 1,${startStr},${stopStr},TrackTitle,,0,0,0,,{\\fad(300,300)}${current.title}`
    )
    if (current.artist) {
      header.push(
        `Dialogue: 1,${startStr},${stopStr},TrackArtist,,0,0,0,,{\\fad(300,300)}${current.artist}`
      )
    }
    if (next) {
      const nextText = next.artist ? `${next.artist} - ${next.title}` : next.title
      const spanSec = stopSec - startSec
      const showCountdown = options.showCountdown !== false && spanSec >= 5
      if (!showCountdown) {
        header.push(
          `Dialogue: 1,${startStr},${stopStr},NextTrack,,0,0,0,,{\\fad(250,250)}NEXT · ${nextText}`
        )
      } else {
        const countdownSec = Math.min(15, Math.max(3, Math.floor(spanSec - 2)))
        const staticStopSec = Math.max(startSec + 0.1, stopSec - countdownSec)
        header.push(
          `Dialogue: 1,${startStr},${formatAssTimestamp(staticStopSec)},NextTrack,,0,0,0,,{\\fad(250,0)}NEXT · ${nextText}`
        )
        for (let rem = countdownSec; rem >= 1; rem -= 1) {
          const tickStart = Math.max(staticStopSec, stopSec - rem)
          const tickEnd = rem === 1 ? stopSec : Math.min(stopSec, stopSec - rem + 1)
          if (tickEnd <= tickStart) continue
          const fadeTag = rem === 1 ? '{\\fad(0,180)}' : ''
          header.push(
            `Dialogue: 2,${formatAssTimestamp(tickStart)},${formatAssTimestamp(tickEnd)},NextCountdown,,0,0,0,,${fadeTag}NEXT IN ${rem}s · ${nextText}`
          )
        }
      }
    }
  }

  return header.join('\n') + '\n'
}

export function buildMixtapeVideoFilterComplex(options: MixtapeVideoFilterOptions): string {
  const aspect: MixtapeVideoAspect = options.aspect ?? '16:9'
  const visualizer: MixtapeVideoVisualizer = options.visualizer ?? 'waveform'
  const themeSpec = resolveVideoThemeSpec(options.theme)
  const { width, height } = resolveVideoDimensions(aspect)
  const portrait = aspect === '9:16'
  const fps = options.fps ?? 30
  const durationSec = Math.max(0.1, Number(options.totalDurationSec) || 0.1)
  const covers = options.covers ?? []

  const waveW = Math.round((width * (portrait ? 0.86 : 0.875)) / 2) * 2
  const waveH = Math.round((height * (portrait ? 0.16 : 0.26)) / 2) * 2
  const waveX = Math.round((width - waveW) / 2)
  const boxY = portrait ? 1220 : Math.round(height * 0.54)
  const boxH = waveH + 24
  const waveY = boxY + 12

  const parts: string[] = []
  const needsVis = visualizer !== 'minimal'
  if (options.audioFilters && options.audioFilters.length > 0) {
    parts.push(
      needsVis
        ? `[0:a]${options.audioFilters.join(',')},asplit=2[aout][avis]`
        : `[0:a]${options.audioFilters.join(',')}[aout]`
    )
  } else {
    parts.push(needsVis ? '[0:a]asplit=2[aout][avis]' : '[0:a]anull[aout]')
  }

  if (visualizer === 'waveform') {
    parts.push(
      `[avis]showwaves=s=${waveW}x${waveH}:mode=cline:rate=${fps}:colors=${themeSpec.waveColors}:scale=sqrt[vis]`
    )
  } else if (visualizer === 'spectrum') {
    parts.push(
      `[avis]showspectrum=s=${waveW}x${waveH}:mode=combined:color=${themeSpec.spectrumColor}:slide=scroll:scale=sqrt,fps=${fps}[vis]`
    )
  }

  const baseDecor = [
    `drawbox=x=0:y=0:w=${width}:h=4:color=${themeSpec.accent}@0.9:t=fill`,
    ...(needsVis
      ? [
          `drawbox=x=${waveX}:y=${boxY}:w=${waveW}:h=${boxH}:color=${themeSpec.panelBg}@0.72:t=fill`,
          `drawbox=x=${waveX}:y=${boxY}:w=${waveW}:h=${boxH}:color=${themeSpec.accent}@0.28:t=2`
        ]
      : []),
    `drawbox=x=0:y=${height - 10}:w=${width}:h=10:color=#1e293b@0.85:t=fill`
  ].join(',')

  if (covers.length > 0) {
    const firstInput = covers[0].inputIndex
    parts.push(
      `[${firstInput}:v]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},gblur=sigma=28,eq=brightness=-0.30:saturation=1.2,fps=${fps},${baseDecor}[bg]`
    )
  } else {
    parts.push(`color=c=${themeSpec.bg}:s=${width}x${height}:r=${fps},${baseDecor}[bg]`)
  }

  let currentLabel = 'bg'
  if (covers.length > 0) {
    const coverSize = portrait ? 540 : 340
    const coverX = portrait ? Math.round((width - coverSize) / 2) : 120
    const coverY = portrait ? 240 : 150
    const uniqueInputs = [...new Set(covers.map((c) => c.inputIndex))]
    for (const idx of uniqueInputs) {
      parts.push(
        `[${idx}:v]scale=${coverSize}:${coverSize}:force_original_aspect_ratio=increase,crop=${coverSize}:${coverSize},pad=${coverSize + 8}:${coverSize + 8}:4:4:color=${themeSpec.accent}@0.35[cov_${idx}]`
      )
    }
    covers.forEach((seg, i) => {
      const nextLabel = `with_cov_${i}`
      const enableExpr = `between(t,${seg.startSec.toFixed(3)},${seg.endSec.toFixed(3)})`
      parts.push(
        `[${currentLabel}][cov_${seg.inputIndex}]overlay=x=${coverX - 4}:y=${coverY - 4}:enable='${enableExpr}':shortest=1[${nextLabel}]`
      )
      currentLabel = nextLabel
    })
  }

  if (needsVis) {
    parts.push(`[${currentLabel}][vis]overlay=x=${waveX}:y=${waveY}:shortest=1[with_vis]`)
    currentLabel = 'with_vis'
  }

  parts.push(`color=c=${themeSpec.accent}:s=${width}x10:r=${fps}[pbar]`)
  parts.push(
    `[${currentLabel}][pbar]overlay=x='-${width}*(1-min(1,t/${durationSec.toFixed(3)}))':y=${height - 10}:shortest=1[with_bar]`
  )

  const escapedAss = escapeFfmpegFilterPath(options.assFilePath)
  parts.push(`[with_bar]ass=filename='${escapedAss}'[vout]`)
  return parts.join(';')
}

export function buildMixtapeVideoCoverSegments(options: {
  totalDurationSec: number
  trackInputs: readonly { startSec: number; inputIndex?: number }[]
  customInputIndex?: number
  customMode?: MixtapeVideoCoverMode
}): MixtapeVideoCoverSegment[] {
  const durationSec = Math.max(0.5, Number(options.totalDurationSec) || 0.5)
  if (options.customInputIndex !== undefined && options.customMode === 'override') {
    return [{ inputIndex: options.customInputIndex, startSec: 0, endSec: durationSec }]
  }
  const ordered = [...options.trackInputs]
    .filter((item) => Number.isFinite(item.startSec) && item.startSec < durationSec)
    .sort((a, b) => a.startSec - b.startSec)

  const rawSegments: MixtapeVideoCoverSegment[] = []
  for (let i = 0; i < ordered.length; i += 1) {
    const item = ordered[i]
    const resolvedIndex = item.inputIndex ?? options.customInputIndex
    if (resolvedIndex === undefined) continue
    const segStart = i === 0 ? 0 : Math.max(0, item.startSec)
    const nextStart = ordered[i + 1]?.startSec
    const segEnd = nextStart !== undefined ? Math.max(segStart + 0.1, nextStart) : durationSec
    const prev = rawSegments[rawSegments.length - 1]
    if (prev && prev.inputIndex === resolvedIndex && Math.abs(prev.endSec - segStart) < 1e-3) {
      prev.endSec = segEnd
    } else {
      rawSegments.push({ inputIndex: resolvedIndex, startSec: segStart, endSec: segEnd })
    }
  }
  if (rawSegments.length === 0 && options.customInputIndex !== undefined) {
    return [{ inputIndex: options.customInputIndex, startSec: 0, endSec: durationSec }]
  }
  return rawSegments
}
