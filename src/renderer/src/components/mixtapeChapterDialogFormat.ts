export type ChapterExportFormat = 'youtube' | 'numbered' | 'plain' | 'markdown'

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

export function formatChapterText(sourceText: string, format: ChapterExportFormat): string {
  if (format === 'youtube') return sourceText
  const entries = parseChapterLines(sourceText)
  if (!entries.length) return sourceText
  const padWidth = Math.max(2, String(entries.length).length)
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
  const rows = entries.map((entry, idx) => {
    const safeLabel = entry.label.replace(/\|/g, '\\|')
    return `| ${idx + 1} | ${entry.time || '—'} | ${safeLabel} |`
  })
  return ['| # | Time | Track |', '| --- | --- | --- |', ...rows].join('\n')
}
