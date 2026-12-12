import { useStudioVst } from './useStudioVst'
import { computed, ref, watch } from 'vue'
import {
  readStudioTrackBlocks,
  TRACK_BLOCK_LIMIT,
  type StudioTrackBlock,
  type StudioFxRange,
  type StudioFxRanges,
  type StudioTransitionEffect
} from '@shared/mixtapeStudioTransitionFx'
import type { useMixtape } from '../useMixtape'
import type { useMixtapePageUi } from './useMixtapePageUi'
import type { StudioTransitionFxControls } from './useStudioTransitionFx'
import { transitionMusicalClock } from './timelineBeatNavigation'
import { zoomToTimelineRange } from './timelineRangeZoom'
import { studioLaneStride } from './studioTimelineGeometry'
import { LANE_PADDING_TOP } from './constants'
import type { TransitionDirectoryRow } from './transitionDirectory'

export function useStudioTrackFx(
  mix: ReturnType<typeof useMixtape>,
  ui: ReturnType<typeof useMixtapePageUi>
) {
  const trackId = ref('')
  const selectedId = ref('')
  const selected = ref<StudioTransitionEffect>('filter')
  const busy = ref(false)
  const bars = ref(4)
  const vst = useStudioVst(mix, ui, trackId, busy)
  async function save(
    id: string,
    previous: StudioTrackBlock[],
    list: StudioTrackBlock[],
    project: string
  ) {
    // Detach reactive rows before passing either side of the edit to Electron.
    const blocks = readStudioTrackBlocks(previous)
    const error = () => ui.showToast(mix.t('mixtape.studio.blockSaveError'))
    async function write(before: StudioTrackBlock[], after: StudioTrackBlock[]) {
      if (busy.value || mix.outputRunning.value || mix.mixtapePlaylistId.value !== project)
        return false
      busy.value = true
      try {
        const ok = await window.electron.ipcRenderer.invoke('mixtape:studio-track-blocks', {
          playlistId: project,
          trackId: id,
          before,
          after
        })
        if (!ok) throw Error('MIXTAPE_TRACK_BLOCK_WRITE_CONFLICT')
        const latest = mix.tracks.value.find((track) => track.id === id)
        if (!latest || mix.mixtapePlaylistId.value !== project) return false
        latest.studioTrackBlocks = after
        if (mix.transportPlaying.value || mix.transportDecoding.value)
          void mix.startTransportFrom(mix.playheadSec.value)
        return true
      } catch (e) {
        console.error('[mixtape] failed to edit track effect blocks', e)
        error()
        return false
      } finally {
        busy.value = false
      }
    }

    if (list.length > TRACK_BLOCK_LIMIT)
      return ui.showToast(mix.t('mixtape.studio.blockLimit', { count: TRACK_BLOCK_LIMIT }))
    const next = readStudioTrackBlocks(list)
    if (next.length !== list.length) return error()
    if (JSON.stringify(blocks) === JSON.stringify(next)) return true
    if (!(await write(blocks, next))) return false
    ui.pushExternalUndoStep(
      () => write(next, blocks),
      () => write(blocks, next)
    )

    return true
  }
  function close() {
    trackId.value = ''
    selectedId.value = ''
  }
  function open(id: string, blockId?: string) {
    vst.visible.value = false
    const blocks = mix.tracks.value.find((item) => item.id === id)?.studioTrackBlocks
    trackId.value = id
    const chosen = blocks?.find((item) => item.id === blockId) ?? blocks?.[0]
    selectedId.value = chosen?.id ?? ''
    selected.value = chosen?.effect ?? 'filter'
  }
  watch(mix.mixtapePlaylistId, close)
  const state = computed(() => {
    const id = trackId.value
    if (!id) return
    const item = mix.laneTracks.value.flat().find((item) => item.track.id === id)
    const track = mix.tracks.value.find((track) => track.id === id)
    if (!item || !track) return
    const start = item.startSec
    const duration = mix.resolveTrackDurationSeconds(track)
    if (!(duration > 0)) return
    const end = start + duration
    const clock = transitionMusicalClock(item, mix.resolveTrackSourceDurationSeconds)
    const origin = clock.beatAt(start)
    const local = (beat: number) =>
      Math.min(1, Math.max(0, (clock.timeAt(origin + beat) - start) / duration))
    const row: TransitionDirectoryRow = {
      start,
      end,
      items: [item],
      keys: [],
      bpms: [],
      compatible: null
    }
    const project = mix.mixtapePlaylistId.value
    const blocks = readStudioTrackBlocks(track.studioTrackBlocks)
    const disabled =
      busy.value ||
      mix.outputRunning.value ||
      ui.projectGainBusy.value ||
      !!ui.audition.session.value?.trackOverrides
    async function commit(list: StudioTrackBlock[], focus?: StudioTrackBlock) {
      if (disabled || !(await save(id, blocks, list, project))) return
      if (trackId.value !== id || !focus) return
      selectBlock(focus)
      if (blocks.length < list.length && !mix.transportPlaying.value) {
        const left = start + local(focus.startBeat) * duration
        const right = start + local(focus.endBeat) * duration
        const scale = mix.resolveSampleTimelineScale()
        const x = left * scale - mix.timelineScrollLeft.value
        const width = (right - left) * scale
        if (width < 80 || x + width <= 0 || x >= mix.timelineViewportWidth.value)
          void zoomToTimelineRange(mix, left, right, width < 80 ? 0.36 : undefined)
      }
    }
    function selectBlock(block: StudioTrackBlock) {
      vst.visible.value = false
      selectedId.value = block.id
      selected.value = block.effect
    }
    function locate(block: StudioTrackBlock) {
      selectBlock(block)
      const left = start + local(block.startBeat) * duration
      mix.transitionAudio.seek(left)
      void zoomToTimelineRange(mix, left, start + local(block.endBeat) * duration, 0.62)
    }
    function defaultRange(length = bars.value * 4, head = mix.playheadSec.value) {
      const beat = head >= start && head < end ? clock.beatAt(head) - origin : 0
      return { start: local(beat), end: local(beat + length) }
    }
    function remove(block: StudioTrackBlock) {
      void commit(blocks.filter((other) => other.id !== block.id))
    }
    function change(
      effect: StudioTransitionEffect,
      range: StudioFxRange,
      block?: StudioTrackBlock
    ) {
      if (!block && blocks.length >= TRACK_BLOCK_LIMIT)
        return ui.showToast(mix.t('mixtape.studio.blockLimit', { count: TRACK_BLOCK_LIMIT }))
      const beat = (at: number) =>
        Math.max(0, Number((clock.beatAt(start + at * duration) - origin).toFixed(7)))
      const next = {
        id: block?.id ?? crypto.randomUUID(),
        effect,
        startBeat: beat(range.start),
        endBeat: beat(range.end),
        curve: range.curve,
        bands: range.bands,
        scratch: range.scratch,
        period: range.period,
        delay: range.delay,
        mix: range.mix
      }
      void commit(
        block ? blocks.map((other) => (other.id === block.id ? next : other)) : [...blocks, next],
        next
      )
    }
    const current = (effect: StudioTransitionEffect) =>
      blocks.find((b) => b.effect === effect && b.id === selectedId.value) ??
      blocks.find((b) => b.effect === effect)
    const rangeOf = ({
      startBeat,
      endBeat,
      curve,
      mix,
      bands,
      period,
      scratch,
      delay
    }: StudioTrackBlock): StudioFxRange => ({
      start: local(startBeat),
      end: local(endBeat),
      curve,
      delay,
      bands,
      period,
      scratch,
      mix
    })
    const ranges: StudioFxRanges = {}
    for (const b of blocks) ranges[b.effect] = rangeOf(current(b.effect)!)
    function apply(effect: StudioTransitionEffect, range: StudioFxRange) {
      const block = current(effect)
      change(effect, block ? range : { ...range, ...defaultRange() }, block)
    }
    const controls: StudioTransitionFxControls = {
      soloTarget: (effect) => {
        const block = current(effect)
        if (block) return { trackId: id, blockId: block.id, effect }
      },
      clearAll: () => void commit([]),
      newRange: defaultRange,
      insertBlock: (effect, range) => change(effect, range),
      active: [...new Set(blocks.map((b) => b.effect))],
      busy: disabled,
      selected: selected.value,
      select(effect) {
        selected.value = effect
        selectedId.value = current(effect)?.id ?? ''
      },
      apply,
      setRange: apply,
      ranges,
      playhead: () => mix.playheadSec.value,
      toggle(effect) {
        const block = current(effect)
        if (block) remove(block)
        else change(effect, defaultRange())
      }
    }
    // Lay concurrent effects on separate strips without using vertical space for gaps.
    const ends: number[] = []
    const strips = [...blocks]
      .sort((a, b) => a.startBeat - b.startBeat)
      .map((block) => {
        let lane = ends.findIndex((end) => end <= block.startBeat)
        if (lane === -1) lane = ends.length
        ends[lane] = block.endBeat
        const effect = block.effect
        const control: StudioTransitionFxControls = {
          ...controls,
          active: [effect],
          soloTarget: () => ({ trackId: id, blockId: block.id, effect }),
          ranges: { [effect]: rangeOf(block) },
          select: () => selectBlock(block),
          setRange: (_, range) => change(effect, range, block),
          toggle: () => remove(block)
        }
        return { block, lane, control, at: start + local(block.startBeat) * duration }
      })
    const height = mix.laneHeight.value
    const style = {
      top: LANE_PADDING_TOP + studioLaneStride(height) * item.laneIndex + 20 + 'px',
      height: Math.max(20, height - 23) + 'px'
    }
    return {
      row,
      track,
      grid: { start, end, clock },
      strips,
      stride: Math.max(15, Math.min(21, Math.floor((height - 23) / Math.max(1, ends.length)))),
      style,
      controls,
      locate,
      selected: current(selected.value),
      remove,
      add: () => change(selected.value, defaultRange()),
      insert: (
        effect: StudioTransitionEffect,
        at?: number,
        preset?: StudioFxRange,
        beats?: number
      ) =>
        change(effect, {
          ...preset,
          ...defaultRange(beats ?? (effect === 'scratch' ? 4 : undefined), at)
        })
    }
  })
  return { state, bars, open, close, trackId, save, busy, vst }
}
