import { mixtapeChapterRows, type MixtapeChapterTrackInput } from './mixtapeChapterText'

const quoted = (text: string) => '"' + text.replace(/"/g, '′').replace(/[\r\n\t]+/g, ' ') + '"'

export function buildMixCueSheet(filename: string, tracks: MixtapeChapterTrackInput[]): string {
  const rows = mixtapeChapterRows(tracks)
  const grouped = new Map<number, { title: string; artist: string }[]>()
  rows.forEach((row, i) => {
    const frame = i === 0 ? 0 : Math.round(row.entrySec * 75)
    const group = grouped.get(frame) || []
    group.push(row)
    grouped.set(frame, group)
  })
  if (!grouped.size) return ''
  if (grouped.size > 99) throw Error('mixtape.cueTrackLimit')
  const lines = ['FILE ' + quoted(filename) + ' WAVE']
  let index = 0
  const pad = (n: number) => String(n).padStart(2, '0')
  for (const [frame, group] of grouped) {
    lines.push(
      '  TRACK ' + pad(++index) + ' AUDIO',
      '    TITLE ' + quoted(group.map((r) => r.title).join(' / '))
    )
    const artists = [...new Set(group.map((r) => r.artist).filter(Boolean))]
    if (artists.length) lines.push('    PERFORMER ' + quoted(artists.join(' / ')))
    lines.push(
      '    INDEX 01 ' +
        [Math.floor(frame / 4500), Math.floor(frame / 75) % 60, frame % 75].map(pad).join(':')
    )
  }
  return lines.join('\r\n') + '\r\n'
}
