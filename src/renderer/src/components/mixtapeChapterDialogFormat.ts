export type ChapterExportFormat =
  'youtube' | 'soundcloud' | 'numbered' | 'plain' | 'markdown' | 'cue'

export type ParsedChapterEntry = {
  time: string
  label: string
}

const CHAPTER_LINE_RE = /^(\d{1,2}:\d{2}(?::\d{2})?)\s+(.+)$/

export function parseChapterLines(text: string): ParsedChapterEntry[] {
  const entries: ParsedChapterEntry[] = []
  for (const raw of text.split(/\r?\n/)) {
    const trimmed = raw.trim()
    if (!trimmed) continue
    const match = CHAPTER_LINE_RE.exec(trimmed)
    if (match) {
      entries.push({ time: match[1], label: match[2].trim() })
    } else {
      entries.push({ time: '', label: trimmed })
    }
  }
  return entries
}

function parseTimestampSeconds(time: string): number | null {
  if (!time) return null
  const parts = time.split(':').map((part) => Number(part))
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null
  if (parts.length === 2) return parts[0] * 60 + parts[1]
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2]
  return null
}

function formatBracketedTime(time: string): string {
  const totalSec = parseTimestampSeconds(time)
  if (totalSec === null) return ''
  const hours = Math.floor(totalSec / 3600)
  const minutes = Math.floor((totalSec % 3600) / 60)
  const seconds = totalSec % 60
  if (hours > 0) {
    return `[${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}]`
  }
  return `[${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}]`
}

export function toCueIndexTime(time: string): string {
  const totalSec = parseTimestampSeconds(time)
  if (totalSec === null) return '00:00:00'
  const totalMinutes = Math.floor(totalSec / 60)
  const seconds = totalSec % 60
  return `${String(totalMinutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}:00`
}

function sanitizeCueText(value: string): string {
  return value.replace(/"/g, "'").trim()
}

function splitArtistTitle(label: string): { performer: string; title: string } {
  const sepIndex = label.indexOf(' - ')
  if (sepIndex > 0) {
    const performer = label.slice(0, sepIndex).trim()
    const title = label.slice(sepIndex + 3).trim()
    if (performer && title) return { performer, title }
  }
  return { performer: '', title: label.trim() }
}

export function resolveChapterDownloadMeta(format: ChapterExportFormat): {
  filename: string
  mime: string
} {
  if (format === 'markdown') {
    return { filename: 'chapters.md', mime: 'text/markdown;charset=utf-8' }
  }
  if (format === 'cue') {
    return { filename: 'chapters.cue', mime: 'application/x-cue;charset=utf-8' }
  }
  return { filename: 'chapters.txt', mime: 'text/plain;charset=utf-8' }
}

export function formatChapterText(sourceText: string, format: ChapterExportFormat): string {
  if (format === 'youtube') return sourceText
  const entries = parseChapterLines(sourceText)
  if (!entries.length) return sourceText
  const padWidth = Math.max(2, String(entries.length).length)
  if (format === 'soundcloud') {
    return entries
      .map((entry) => {
        const stamp = formatBracketedTime(entry.time)
        return stamp ? `${stamp} ${entry.label}` : entry.label
      })
      .join('\n')
  }
  if (format === 'numbered') {
    return entries
      .map((entry, idx) => {
        const num = String(idx + 1).padStart(padWidth, '0')
        return entry.time ? `${num}. [${entry.time}] ${entry.label}` : `${num}. ${entry.label}`
      })
      .join('\n')
  }
  if (format === 'plain') {
    return entries
      .map((entry, idx) => `${String(idx + 1).padStart(padWidth, '0')}. ${entry.label}`)
      .join('\n')
  }
  if (format === 'cue') {
    const lines = ['REM GENRE "DJ Mix"', 'TITLE "Mixtape"', 'FILE "mixtape.wav" WAVE']
    entries.forEach((entry, idx) => {
      const trackNo = String(idx + 1).padStart(2, '0')
      const { performer, title } = splitArtistTitle(entry.label)
      lines.push(`  TRACK ${trackNo} AUDIO`)
      lines.push(`    TITLE "${sanitizeCueText(title || `Track ${trackNo}`)}"`)
      if (performer) {
        lines.push(`    PERFORMER "${sanitizeCueText(performer)}"`)
      }
      lines.push(`    INDEX 01 ${toCueIndexTime(entry.time)}`)
    })
    return lines.join('\n')
  }
  const rows = entries.map((entry, idx) => {
    const safeLabel = entry.label.replace(/\|/g, '\\|')
    return `| ${idx + 1} | ${entry.time || '—'} | ${safeLabel} |`
  })
  return ['| # | Time | Track |', '| --- | --- | --- |', ...rows].join('\n')
}
