import type { MixtapeChapterTrackInput } from './mixtapeChapterText'

export type MixtapeVideoOverlayOptions = {
  mixTitle: string
  totalDurationSec: number
  chapters?: readonly MixtapeChapterTrackInput[]
}

export type MixtapeVideoFilterOptions = {
  assFilePath: string
  audioFilters?: readonly string[]
  width?: number
  height?: number
  fps?: number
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
  const durationSec = Math.max(0.5, Number(options.totalDurationSec) || 0.5)
  const mixTitle = escapeAssText(options.mixTitle || 'Mixtape')
  const endStamp = formatAssTimestamp(durationSec)

  const header = [
    '[Script Info]',
    'ScriptType: v4.00+',
    'PlayResX: 1920',
    'PlayResY: 1080',
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    'Style: MixHeader,Arial,34,&H00CBD5E1,&H000000FF,&H000B1020,&H00000000,-1,0,0,0,100,100,1,0,1,1,0,7,120,120,76,1',
    'Style: TrackMeta,Arial,30,&H00F8BD38,&H000000FF,&H000B1020,&H00000000,-1,0,0,0,100,100,2,0,1,1,0,8,120,120,250,1',
    'Style: TrackTitle,Arial,68,&H00FFFFFF,&H000000FF,&H000B1020,&H80000000,-1,0,0,0,100,100,0,0,1,2,2,8,120,120,305,1',
    'Style: TrackArtist,Arial,40,&H00B8C4D4,&H000000FF,&H000B1020,&H00000000,0,0,0,0,100,100,0.5,0,1,1,0,8,120,120,400,1',
    'Style: NextTrack,Arial,28,&H0094A3B8,&H000000FF,&H000B1020,&H00000000,0,0,0,0,100,100,0.5,0,1,1,0,2,120,120,86,1',
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    `Dialogue: 0,0:00:00.00,${endStamp},MixHeader,,0,0,0,,${mixTitle}`
  ]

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
      header.push(
        `Dialogue: 1,${startStr},${stopStr},NextTrack,,0,0,0,,{\\fad(250,250)}NEXT · ${nextText}`
      )
    }
  }

  return header.join('\n') + '\n'
}

export function buildMixtapeVideoFilterComplex(options: MixtapeVideoFilterOptions): string {
  const width = options.width ?? 1920
  const height = options.height ?? 1080
  const fps = options.fps ?? 30
  const waveW = Math.round((width * 0.875) / 2) * 2
  const waveH = Math.round((height * 0.26) / 2) * 2
  const waveX = Math.round((width - waveW) / 2)
  const boxY = Math.round(height * 0.52)
  const boxH = waveH + 24
  const waveY = boxY + 12

  const audioChain =
    options.audioFilters && options.audioFilters.length > 0
      ? `[0:a]${options.audioFilters.join(',')},asplit=2[aout][avis]`
      : '[0:a]asplit=2[aout][avis]'

  const escapedAss = escapeFfmpegFilterPath(options.assFilePath)

  return [
    audioChain,
    `[avis]showwaves=s=${waveW}x${waveH}:mode=cline:rate=${fps}:colors=0x38bdf8|0x818cf8:scale=sqrt[wave]`,
    `color=c=#0b1020:s=${width}x${height}:r=${fps},drawbox=x=0:y=0:w=${width}:h=4:color=#38bdf8@0.9:t=fill,drawbox=x=${waveX}:y=${boxY}:w=${waveW}:h=${boxH}:color=#111827@0.75:t=fill,drawbox=x=${waveX}:y=${boxY}:w=${waveW}:h=${boxH}:color=#38bdf8@0.24:t=2[bg]`,
    `[bg][wave]overlay=x=${waveX}:y=${waveY}:shortest=1,ass=filename='${escapedAss}'[vout]`
  ].join(';')
}
