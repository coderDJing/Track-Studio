export type TracklistTxtTrackInput = {
  title: string
  artist?: string
  startSec: number
  bpm?: number
  key?: string
}

export type TracklistTxtExportInput = {
  title: string
  totalDurationSec?: number
  tracks: TracklistTxtTrackInput[]
}

export function formatChapterTimestamp(sec: number, includeHours: boolean): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0))
  const hours = Math.floor(safe / 3600)
  const minutes = Math.floor((safe % 3600) / 60)
  const seconds = safe % 60
  if (includeHours || hours > 0) {
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
  }
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

export function buildTracklistChaptersTxt(input: TracklistTxtExportInput): string {
  const title = String(input.title || 'Mixtape')
    .replace(/[\r\n]+/g, ' ')
    .trim()
  const totalSec =
    input.totalDurationSec ??
    (input.tracks.length ? input.tracks[input.tracks.length - 1].startSec : 0)
  const useHours = totalSec >= 3600
  const bpms = input.tracks
    .map((t) => t.bpm)
    .filter((b): b is number => typeof b === 'number' && Number.isFinite(b) && b > 0)
  const minBpm = bpms.length ? Math.min(...bpms) : 0
  const maxBpm = bpms.length ? Math.max(...bpms) : 0

  const headerMeta = [
    `${input.tracks.length} Tracks`,
    totalSec > 0 ? formatChapterTimestamp(totalSec, useHours) : '',
    bpms.length
      ? Math.abs(maxBpm - minBpm) < 0.1
        ? `${Number(minBpm.toFixed(1))} BPM`
        : `${Number(minBpm.toFixed(1))}–${Number(maxBpm.toFixed(1))} BPM`
      : ''
  ]
    .filter(Boolean)
    .join(' · ')

  const lines: string[] = [title, headerMeta, '']
  input.tracks.forEach((track, index) => {
    const startSec = index === 0 ? 0 : Math.max(0, track.startSec)
    const stamp = formatChapterTimestamp(startSec, useHours)
    const label = [track.artist?.trim(), track.title?.trim() || `Track ${index + 1}`]
      .filter(Boolean)
      .join(' - ')
      .replace(/[\r\n]+/g, ' ')
    lines.push(`${stamp} ${label}`)
  })
  lines.push('')
  return lines.join('\n')
}
