import { computed, ref, watch, type InjectionKey } from 'vue'
import {
  TRACK_BLOCK_LIMIT,
  type StudioFxRange,
  studioTransitionEffects,
  type StudioFxRanges,
  type StudioTransitionEffect
} from '@shared/mixtapeStudioTransitionFx'
import type { useMixtape } from '../useMixtape'
import type { useMixtapePageUi } from './useMixtapePageUi'
import type { StudioTransitionFxControls } from './useStudioTransitionFx'
import type { createFxRecorder } from './studioFxRecorder'
import type { createStudioFxDrag } from './studioFxDrag'
import { sampleClipLength, sampleSourceDuration } from './timelineSampleClips'
import { sampleFxScope, visibleSampleBlocks, type SampleBlock } from './studioSampleFx'
import { useStudioVst } from './useStudioVst'
import {
  editSampleBlock,
  boundSampleBlock,
  sampleBlockGap,
  sampleBlockKey
} from './studioSampleBlockEdit'

export function useStudioSampleFx(
  mix: ReturnType<typeof useMixtape>,
  ui: ReturnType<typeof useMixtapePageUi>,
  drag: ReturnType<typeof createStudioFxDrag>,
  recorder: ReturnType<typeof createFxRecorder>
) {
  const id = mix.display.sampleFxId
  const selected = ref<StudioTransitionEffect>('filter')
  const selection = ref('')
  const state = computed(() => {
    if (!id.value) return
    const clip = mix.sampleClips.clips.value.find((c) => c.id === id.value)
    if (!clip) return
    const source = mix.tracks.value.find((t) => t.id === clip.trackId)
    const length = sampleClipLength(
      clip,
      source ? sampleSourceDuration(source, mix.resolveTrackDurationSeconds, clip) : 0
    )
    if (!length) return
    const grid = sampleFxScope(clip, length, clip.externalSource ? 120 : source?.bpm)
    const blocks = visibleSampleBlocks(clip, grid)
    const lane = (effect: StudioTransitionEffect) => blocks.filter((b) => b.effect === effect)
    const current = (effect: StudioTransitionEffect) => {
      const siblings = lane(effect)
      return siblings.find((b) => sampleBlockKey(b) === selection.value) ?? siblings[0]
    }
    const ranges: StudioFxRanges = {}
    const active = studioTransitionEffects.filter((effect) => {
      const block = current(effect)
      if (!block) return false
      ranges[effect] = block.range
      return true
    })
    const busy = ui.sampleClipProps.value.busy || mix.outputRunning.value
    function choose(block: SampleBlock) {
      selected.value = block.effect
      selection.value = sampleBlockKey(block)
    }
    function write(effect: StudioTransitionEffect, previous?: SampleBlock, range?: StudioFxRange) {
      if (!clip || busy) return
      const result = editSampleBlock(clip, grid, effect, previous, range)
      if (!result)
        return ui.showToast(mix.t('mixtape.studio.sampleFxLimit', { count: TRACK_BLOCK_LIMIT }))
      selected.value = effect
      selection.value = result.key
      void ui.saveSampleClip(result.updated)
    }
    function change(block: SampleBlock, range: StudioFxRange) {
      write(block.effect, block, boundSampleBlock(lane(block.effect), block, range))
    }
    function gap(effect: StudioTransitionEffect, fraction: number, beats: number) {
      if (busy || recorder.active.value) return
      return sampleBlockGap(
        lane(effect),
        fraction,
        (start) => {
          const time = grid.start + start * length
          return (grid.clock.timeAt(grid.clock.beatAt(time) + beats) - time) / length
        },
        length
      )
    }
    function insert(
      effect: StudioTransitionEffect,
      at: number,
      preset?: StudioFxRange,
      beats = 4,
      explicit = false
    ) {
      if (busy || recorder.active.value) return
      const siblings = lane(effect)
      const fraction =
        at >= grid.start && at < grid.end
          ? (at - grid.start) / length
          : (current(effect)?.range.end ?? 0)
      const existing = siblings.find((b) => b.range.start <= fraction && b.range.end > fraction)
      if (!explicit && existing) {
        choose(existing)
        if (preset)
          change(existing, { ...preset, start: existing.range.start, end: existing.range.end })
        return
      }
      const span = gap(effect, fraction, beats)
      if (!span) return ui.showToast(mix.t('mixtape.studio.sampleFxFull'))
      write(effect, undefined, { ...preset, ...span })
    }
    const apply: StudioTransitionFxControls['apply'] = (effect, range) => {
      const block = current(effect)
      if (block) change(block, range)
      else write(effect, undefined, range)
    }
    const target = (block: SampleBlock) => ({
      trackId: grid.trackId,
      blockId: block.id,
      effect: block.effect
    })
    const controls: StudioTransitionFxControls = {
      busy,
      active,
      selected: selected.value,
      ranges,
      soloTarget(effect) {
        const block = current(effect)
        return block && target(block)
      },
      playhead: () => mix.playheadSec.value,
      apply,
      select(effect) {
        selected.value = effect
      },
      clearAll() {
        if (!clip || busy) return
        const updated = { ...clip }
        delete updated.studioFxRanges
        delete updated.studioFxBlocks
        void ui.saveSampleClip(updated)
      },
      setRange: apply,
      toggle(effect) {
        const block = current(effect)
        if (block) write(effect, block)
        else apply(effect, { start: 0, end: 1 })
      },
      sampleDrop: {
        preview: gap,
        commit: (effect, range) => write(effect, undefined, range)
      }
    }
    const focus = current(selected.value)
    const strips = lane(selected.value).map((block) => {
      const { effect, range } = block
      const control: StudioTransitionFxControls = {
        ...controls,
        active: [effect],
        ranges: { [effect]: range },
        soloTarget: () => target(block),
        select: () => choose(block),
        constrainRange: (_, value) => boundSampleBlock(lane(effect), block, value),
        setRange: (_, value) => change(block, value),
        toggle: () => write(effect, block)
      }
      return { control, key: sampleBlockKey(block), at: grid.start + length * range.start }
    })
    return {
      id: clip.id,
      clip,
      length,
      grid,
      controls,
      strips,
      insert,
      selectedKey: focus ? sampleBlockKey(focus) : '',
      choose(key: string) {
        const block = blocks.find((b) => sampleBlockKey(b) === key)
        if (block) choose(block)
      }
    }
  })
  const vst = useStudioVst(
    mix,
    ui,
    computed(() => (id.value ? 'sample:' + id.value : '')),
    ref(false),
    false,
    state
  )
  function open(value: string) {
    selection.value = ''
    id.value = value
    selected.value = state.value?.controls.active[0] ?? 'filter'
  }
  function close() {
    id.value = ''
  }
  watch(mix.mixtapePlaylistId, close)
  watch(state, (next) => {
    if (!next) close()
  })
  return { id, state, open, close, drag, recorder, vst }
}
export const studioSampleFxKey: InjectionKey<ReturnType<typeof useStudioSampleFx>> =
  Symbol('studioSampleFx')
