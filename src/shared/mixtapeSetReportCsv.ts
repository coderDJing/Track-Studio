export type SetReportCsvTrackInput = {
  order: number
  startSec: number
  title: string
  artist?: string
  durationSec: number
  bpm?: number
  key?: string
  gainDb?: number | null
  overlapSec?: number
  filePath: string
}

export type SetReportCsvExportInput = {
  title: string
  tracks: SetReportCsvTrackInput[]
}

function escapeCsvCell(value: string | number | undefined | null): string {
  const text = value === undefined || value === null ? '' : String(value)
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`
  }
  return text
}

function formatClock(sec: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0))
  const hours = Math.floor(safe / 3600)
  const minutes = Math.floor((safe % 3600) / 60)
  const seconds = safe % 60
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
  }
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

export function buildSetReportCsv(input: SetReportCsvExportInput): string {
  const header = [
    '#',
    'Start',
    'Title',
    'Artist',
    'Duration',
    'BPM',
    'Key',
    'Gain (dB)',
    'Overlap (s)',
    'File'
  ]
  const rows: string[] = [header.map(escapeCsvCell).join(',')]
  for (const track of input.tracks) {
    const bpmText =
      typeof track.bpm === 'number' && Number.isFinite(track.bpm) && track.bpm > 0
        ? Number(track.bpm.toFixed(1))
        : ''
    const gainText =
      typeof track.gainDb === 'number' && Number.isFinite(track.gainDb)
        ? `${track.gainDb > 0 ? '+' : ''}${track.gainDb.toFixed(1)}`
        : '0.0'
    const overlapText =
      typeof track.overlapSec === 'number' &&
      Number.isFinite(track.overlapSec) &&
      track.overlapSec > 0
        ? track.overlapSec.toFixed(1)
        : ''
    rows.push(
      [
        track.order,
        formatClock(track.startSec),
        track.title,
        track.artist ?? '',
        formatClock(track.durationSec),
        bpmText,
        track.key ?? '',
        gainText,
        overlapText,
        track.filePath
      ]
        .map(escapeCsvCell)
        .join(',')
    )
  }
  // Prepend UTF-8 BOM for clean Excel opening with CJK characters
  return '\uFEFF' + rows.join('\r\n') + '\r\n'
}
