import { onScopeDispose, ref, watch } from 'vue'
import type { MixtapeArrangementSnapshot } from '@shared/mixtapeArrangement'
import type { useMixtape } from '../useMixtape'
import type { MixtapeCueOverlapPlan } from './mixtapeCueOverlap'
import type { MixtapeTrack } from './types'
import { createStudioRegionStream, STREAM_REGION_SECONDS } from './studioRegionStream'

export type StudioMixMonitor = {
  audio: ReturnType<typeof useMixtape>['transitionAudio']
  tracks: (snapshot: MixtapeArrangementSnapshot) => MixtapeTrack[]
}

export function mixPreviewRange(plan: MixtapeCueOverlapPlan, index: number) {
  const prev = plan.rows[index]
  const row = plan.rows[index + 1]
  if (!prev || !row?.join || (!plan.valid && !plan.unchanged)) return
  const start = Math.max(prev.startSec, row.startSec - 2)
  const end = Math.min(row.startSec + row.durationSec, prev.startSec + prev.durationSec + 3)
  if (!(end > start)) return
  return { start, end, trackIds: [prev.id, row.id] }
}

// Render the same edits that Apply will persist, without touching the working
// tracks, the main playhead or the edit stack.
export function useStudioMixPreview(props: {
  plan: MixtapeCueOverlapPlan | undefined
  busy: boolean
  monitor?: StudioMixMonitor
}) {
  const active = ref(-1),
    loading = ref(false),
    progress = ref(0),
    failed = ref(false)
  let frame = 0,
    revision = 0
  let release: (() => void) | undefined
  function stop() {
    revision++
    cancelAnimationFrame(frame)
    release?.()
    release = undefined
    active.value = -1
    progress.value = 0
    loading.value = false
    failed.value = false
  }
  watch([() => props.plan, () => props.busy], stop, { flush: 'sync' })
  onScopeDispose(stop)
  async function toggle(index: number) {
    const wasActive = active.value === index
    stop()
    const { plan, monitor } = props
    if (!plan) return
    const range = mixPreviewRange(plan, index)
    if (!monitor || !range || wasActive || props.busy) return
    const id = revision
    const stale = () => id !== revision
    active.value = index
    loading.value = true
    function error(cause: unknown) {
      if (stale()) return
      stop()
      failed.value = true
      console.error('[mixtape] could not audition planned transition', cause)
    }
    try {
      const { context, output } = monitor.audio.output()
      await context.resume()
      if (stale()) return
      const tracks = monitor.tracks(plan.snapshot)
      const positions = new Map(
        plan.snapshot.entries.map((entry) => [entry.itemId, entry.startSec])
      )
      const trackOverrides = new Map(tracks.map((track) => [track.id, track]))
      const render = (part: { start: number; end: number }) =>
        monitor.audio.render(
          {
            ...part,
            trackIds: range.trackIds,
            positions,
            trackOverrides
          },
          stale
        )
      const gain = context.createGain()
      gain.gain.value = 0
      gain.connect(output)
      let dispose: (() => void) | undefined
      release = () => {
        const now = context.currentTime
        gain.gain.cancelAndHoldAtTime(now)
        gain.gain.linearRampToValueAtTime(0, now + 0.008)
        setTimeout(() => {
          dispose?.()
          gain.disconnect()
        }, 15)
      }
      let origin: number
      const duration = range.end - range.start
      if (duration > STREAM_REGION_SECONDS) {
        const stream = createStudioRegionStream(range, context, gain, render, error)
        dispose = stream.dispose
        await stream.prepare(0)
        if (stale()) return
        origin = stream.play(0)
      } else {
        const buffer = await render(range)
        if (stale()) return
        const source = context.createBufferSource()
        source.buffer = buffer
        source.loop = true
        source.connect(gain)
        origin = context.currentTime
        source.start(origin)
        dispose = () => {
          source.stop()
          source.disconnect()
        }
      }
      gain.gain.setValueAtTime(0, origin)
      gain.gain.linearRampToValueAtTime(1, origin + 0.008)
      loading.value = false
      function update() {
        if (stale()) return
        progress.value = ((context.currentTime - origin) % duration) / duration
        frame = requestAnimationFrame(update)
      }
      update()
    } catch (cause) {
      error(cause)
    }
  }
  return { active, loading, progress, failed, toggle, stop }
}
