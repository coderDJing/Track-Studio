import { watch } from 'vue'
import type { useMixtape } from '../useMixtape'
import { listTransitionRanges } from './transitionDirectory'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import { sourceWindow } from './timelineStemWindows'
import { transitionBeatClock } from './timelineBeatNavigation'

// Prime the first overlap touching each pending source. Full-song jobs retain their own assets.
export function warmPendingTransitions(mix: ReturnType<typeof useMixtape>) {
  const warmed = new Set<string>()
  watch(
    () => {
      if (mix.mixtapeMixMode.value !== 'stem') return []
      const layout = mix.laneTracks.value.flat()
      if (
        !layout.some(
          ({ track }) => track.stemStatus === 'pending' || track.stemStatus === 'running'
        )
      )
        return []
      const rows = listTransitionRanges(layout, mix.resolveTrackDurationSeconds)
      const windows = new Map<string, { filePath: string; start: number; end: number }>()
      for (const row of rows) {
        for (const item of row.items) {
          const { track } = item
          if (
            windows.has(track.id) ||
            (track.stemStatus !== 'pending' && track.stemStatus !== 'running')
          )
            continue
          const duration = mix.resolveTrackSourceDurationSeconds(track)
          if (!duration) continue
          const { timeMap } = buildTrackRuntimeTempoSnapshot({ track, sourceDurationSec: duration })
          const sliceEnd = transitionBeatClock(
            item,
            row.start,
            mix.resolveTrackSourceDurationSeconds
          )(32)
          const to = Math.min(
            mix.resolveTrackDurationSeconds(track),
            Math.min(row.end, sliceEnd) + 2.4 - item.startSec
          )
          const span = sourceWindow(timeMap, Math.max(0, row.start - item.startSec), to, duration)
          if (span.end > span.start && span.end - span.start <= 180)
            windows.set(track.id, { filePath: track.filePath, ...span })
        }
      }
      return [...windows.values()]
    },
    (windows, _, onCleanup) => {
      let cancelled = false
      const timer = setTimeout(async () => {
        for (const w of windows) {
          const key = JSON.stringify(w)
          if (cancelled || warmed.has(key)) continue
          warmed.add(key)
          try {
            await window.electron.ipcRenderer.invoke('mixtape:audition-stems', { ...w, warm: true })
          } catch {
            warmed.delete(key)
          }
        }
      }, 200)
      onCleanup(() => {
        cancelled = true
        clearTimeout(timer)
      })
    },
    { immediate: true }
  )
}
