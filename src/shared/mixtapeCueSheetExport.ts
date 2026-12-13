export type CueSheetTrackInput = {
  title: string
  artist?: string
  startSec: number
}

export type CueSheetExportInput = {
  title: string
  performer?: string
  audioFileName?: string
  tracks: CueSheetTrackInput[]
}

function escapeCueQuote(raw: string): string {
  return String(raw || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/"/g, "'")
    .trim()
}

/**
 * Formats seconds into standard Red Book CD CUE timestamp `MM:SS:FF` (75 frames/sec).
 */
export function formatCueIndexTime(sec: number): string {
  const safe = Number.isFinite(sec) && sec > 0 ? sec : 0
  const totalFrames = Math.round(safe * 75)
  const frames = totalFrames % 75
  const totalSec = Math.floor(totalFrames / 75)
  const seconds = totalSec % 60
  const minutes = Math.floor(totalSec / 60)
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}:${String(frames).padStart(2, '0')}`
}

export function buildMixtapeCueSheet(input: CueSheetExportInput): string {
  const title = escapeCueQuote(input.title || 'Mixtape')
  const performer = escapeCueQuote(input.performer || 'FRKB Track Studio')
  const file = escapeCueQuote(input.audioFileName || `${title}.wav`)

  const lines: string[] = [
    `REM GENERATOR "FRKB Track Studio"`,
    `PERFORMER "${performer}"`,
    `TITLE "${title}"`,
    `FILE "${file}" WAVE`
  ]

  input.tracks.forEach((track, idx) => {
    const num = String(idx + 1).padStart(2, '0')
    lines.push(`  TRACK ${num} AUDIO`)
    lines.push(`    TITLE "${escapeCueQuote(track.title || `Track ${idx + 1}`)}"`)
    if (track.artist?.trim()) {
      lines.push(`    PERFORMER "${escapeCueQuote(track.artist)}"`)
    }
    lines.push(`    INDEX 01 ${formatCueIndexTime(track.startSec)}`)
  })

  lines.push('')
  return lines.join('\n')
}
