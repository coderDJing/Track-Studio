import { computed, onScopeDispose, ref, watch } from 'vue'
import { masterClock } from './timelineBeatNavigation'
import { mixtapeGlobalTempoPhaseOffsetSec } from './mixtapeGlobalTempoState'
import type { useMixtape } from '../useMixtape'
import type { useTransitionAudition } from './useTransitionAudition'

type Anchor = { start: number; end: number; origin: number; loop: boolean }
type Clock = NonNullable<ReturnType<typeof masterClock>>
// Half-open output windows prevent duplicated clicks at scheduler and loop boundaries.
export function studioMetronomeTicks(grid: Clock, anchor: Anchor, from: number, to: number) {
  const result: { time: number; downbeat: boolean }[] = []
  const duration = anchor.end - anchor.start
  if (!(duration > 0) || to <= anchor.origin) return result
  const first = anchor.loop ? Math.max(0, Math.floor((from - anchor.origin) / duration)) : 0
  const last = anchor.loop ? Math.ceil((to - anchor.origin) / duration) - 1 : 0
  for (let cycle = first; cycle <= last; cycle++) {
    const origin = anchor.origin + cycle * duration
    const left = anchor.start + Math.max(0, from - origin)
    const right = Math.min(anchor.end, anchor.start + to - origin)
    if (right <= left) continue
    for (let beat = Math.ceil(grid.beatAt(left) - 1e-7); beat < grid.beatAt(right) - 1e-7; beat++) {
      result.push({ time: origin + grid.timeAt(beat) - anchor.start, downbeat: beat % 4 === 0 })
    }
  }
  return result
}
export function useStudioMetronome(
  mix: ReturnType<typeof useMixtape>,
  audition: ReturnType<typeof useTransitionAudition>
) {
  const enabled = ref(false)
  const volumeKey = 'mixtape.studio.metronomeVolume'
  const saved = Number(localStorage.getItem(volumeKey) ?? 60)
  const volume = ref(Number.isInteger(saved) && saved >= 0 && saved <= 100 ? saved : 60)
  function setVolume(percent: number) {
    volume.value = Math.min(100, Math.max(0, Math.round(percent)))
  }
  function rememberVolume() {
    localStorage.setItem(volumeKey, String(volume.value))
  }
  const grid = computed(() => masterClock(mixtapeGlobalTempoPhaseOffsetSec.value))
  const nodes = new Set<OscillatorNode>()
  let timer: ReturnType<typeof setInterval> | undefined
  function stop() {
    clearInterval(timer)
    for (const node of nodes) node.stop()
    nodes.clear()
  }
  watch(
    [enabled, grid, mix.transportPlaying, audition.playing, mix.mixtapePlaylistId],
    () => {
      stop()
      if (!enabled.value || !grid.value || !(mix.transportPlaying.value || audition.playing.value))
        return
      const { context, output } = mix.transitionAudio.output()
      let until = context.currentTime,
        lastOrigin = -Infinity
      function schedule() {
        const anchor = audition.clock() ?? mix.transitionAudio.clock()
        if (!anchor || !grid.value) return
        const now = context.currentTime
        if (Math.abs(anchor.origin - lastOrigin) > 0.001) {
          for (const node of nodes) node.stop()
          until = now
        }
        lastOrigin = anchor.origin
        const through = now + 0.12
        for (const { time, downbeat } of studioMetronomeTicks(
          grid.value,
          anchor,
          Math.max(now, until),
          through
        )) {
          if (!volume.value) continue
          const osc = context.createOscillator(),
            level = context.createGain()
          osc.frequency.value = downbeat ? 1560 : 1080
          level.gain.setValueAtTime(0, time)
          // 60% matches the original click level. Keep the downbeat accent at every volume.
          level.gain.linearRampToValueAtTime(
            (downbeat ? 0.003 : 0.002) * volume.value,
            time + 0.002
          )
          level.gain.exponentialRampToValueAtTime(0.0001, time + 0.038)
          osc.connect(level).connect(output)
          osc.onended = () => {
            nodes.delete(osc)
            osc.disconnect()
            level.disconnect()
          }
          nodes.add(osc)
          osc.start(time)
          osc.stop(time + 0.04)
        }
        until = through
      }
      schedule()
      timer = setInterval(schedule, 35)
    },
    { flush: 'sync' }
  )
  onScopeDispose(stop)
  return {
    enabled,
    volume,
    setVolume,
    rememberVolume,
    available: computed(() => !!grid.value),
    toggle: () => {
      enabled.value = !enabled.value
    }
  }
}
