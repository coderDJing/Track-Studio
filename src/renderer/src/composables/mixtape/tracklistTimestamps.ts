import { onScopeDispose, ref } from 'vue'

export type TracklistTimestampEntry = {
  startSec: number
  title: string
  artist?: string | null
}

function formatChapterStamp(sec: number, includeHours: boolean): string {
  const whole = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0))
  const hours = Math.floor(whole / 3600)
  const minutes = Math.floor((whole % 3600) / 60)
  const seconds = whole % 60
  const mm = String(minutes).padStart(2, '0')
  const ss = String(seconds).padStart(2, '0')
  return includeHours ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`
}

export function formatTracklistTimestamps(
  entries: readonly TracklistTimestampEntry[],
  totalDurationSec?: number
): string {
  if (!entries.length) return ''
  const maxSec = Math.max(
    Number.isFinite(totalDurationSec) ? Number(totalDurationSec) : 0,
    ...entries.map((entry) => (Number.isFinite(entry.startSec) ? entry.startSec : 0))
  )
  const includeHours = maxSec >= 3600
  return entries
    .map((entry) => {
      const stamp = formatChapterStamp(entry.startSec, includeHours)
      const artist = entry.artist?.trim() ?? ''
      const title = entry.title.trim()
      const label = artist && title ? `${artist} - ${title}` : title || artist
      return label ? `${stamp} ${label}` : stamp
    })
    .join('\n')
}

export function useCopyTracklistTimestamps(
  getEntries: () => readonly TracklistTimestampEntry[],
  getDurationSec: () => number
) {
  const copied = ref(false)
  let timer: ReturnType<typeof setTimeout> | undefined
  onScopeDispose(() => {
    if (timer) clearTimeout(timer)
  })
  async function copy() {
    const text = formatTracklistTimestamps(getEntries(), getDurationSec())
    if (!text) return false
    try {
      await navigator.clipboard.writeText(text)
      copied.value = true
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        copied.value = false
      }, 1600)
      return true
    } catch (error) {
      console.error('[mixtape] Copy tracklist timestamps failed', error)
      return false
    }
  }
  return { copied, copy }
}
