/** 曲目时长可以是秒数、分:秒或时:分:秒。 */
export function parseSongDurationSeconds(value: unknown): number | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const text = String(value).trim()
  if (!/^(?:\d+:){0,2}\d+(?:\.\d+)?$/.test(text)) return null
  const seconds = text.split(':').reduce((total, part) => total * 60 + Number(part), 0)
  return Number.isFinite(seconds) ? seconds : null
}

export const songDurationSecondsOrZero = (value: unknown): number =>
  parseSongDurationSeconds(value) ?? 0
