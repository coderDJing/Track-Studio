import { computed, onScopeDispose, reactive, ref, watch } from 'vue'
import { readStudioTrackBlocks, type StudioTrackBlock } from '@shared/mixtapeStudioTransitionFx'
import type { useMixtape } from '../useMixtape'
import type { useMixtapePageUi } from './useMixtapePageUi'
import type { useStudioAutomationRecorder } from './useStudioAutomationRecorder'
import type { useStudioTrackFx } from './useStudioTrackFx'
import { transitionMusicalClock } from './timelineBeatNavigation'
import { previewDeckFilter } from './timelineStudioTransitionFx'
import { deckFilterValue, editDeckFilter, recordDeckFilter } from './studioDeckFilter'

export function useStudioDeckFilter(
  mix: ReturnType<typeof useMixtape>,
  ui: ReturnType<typeof useMixtapePageUi>,
  recorder: ReturnType<typeof useStudioAutomationRecorder>,
  fx: ReturnType<typeof useStudioTrackFx>
) {
  const { playing, armed, slots } = recorder
  type Take = { last: number; record: ReturnType<typeof recordDeckFilter> }
  const takes = new Map<string, Take>()
  const recorded = new Map<string, StudioTrackBlock[]>()
  const overrides = reactive(new Map<string, number>())
  const pending = new Map<string, { beat: number; length: number; amount: number }>()
  const saving = ref(false)
  const geometry = computed(() =>
    slots.value.map((item) => {
      if (!item) return
      const { track, startSec } = item
      const clock = transitionMusicalClock(item, mix.resolveTrackSourceDurationSeconds)
      const origin = clock.beatAt(startSec)
      const length = clock.beatAt(startSec + mix.resolveTrackDurationSeconds(track)) - origin
      if (!(length > 0)) return
      return {
        id: track.id,
        length,
        beat: () => Math.max(0, Math.min(length, clock.beatAt(mix.playheadSec.value) - origin))
      }
    })
  )
  const disabled = computed(
    () =>
      !!ui.audition.session.value ||
      fx.busy.value ||
      saving.value ||
      mix.outputRunning.value ||
      ui.projectGainBusy.value ||
      mix.transportDecoding.value ||
      (armed.value && !playing.value)
  )
  function blocks(id: string) {
    return mix.tracks.value.find((t) => t.id === id)?.studioTrackBlocks ?? []
  }
  function value(lane: number) {
    const slot = geometry.value[lane]
    if (!slot) return 0.5
    return overrides.get(slot.id) ?? deckFilterValue(blocks(slot.id), slot.beat())
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  function release(id: string) {
    if (overrides.delete(id)) previewDeckFilter(id)
    const take = takes.get(id)
    if (!take) return
    const block = take.record.finish(take.last)
    if (block) recorded.set(id, [...(recorded.get(id) ?? []), block])
    takes.delete(id)
  }
  async function commit() {
    clearTimeout(timer)
    if (saving.value) return
    const project = mix.mixtapePlaylistId.value
    const jobs = new Map<string, StudioTrackBlock[]>()
    for (const [id, edit] of pending) {
      jobs.set(
        id,
        editDeckFilter(readStudioTrackBlocks(blocks(id)), edit.beat, edit.length, edit.amount)
      )
    }
    pending.clear()
    for (const id of [...overrides.keys()]) release(id)
    for (const [id, list] of recorded) jobs.set(id, [...blocks(id), ...list])
    recorded.clear()
    if (!jobs.size) return
    saving.value = true
    try {
      for (const [id, list] of jobs) {
        if (project !== mix.mixtapePlaylistId.value) break
        if (!(await fx.save(id, readStudioTrackBlocks(blocks(id)), list, project))) closing = false
      }
    } finally {
      saving.value = false
    }
  }
  function write(lane: number, amount: number) {
    const slot = geometry.value[lane]
    if (!slot || disabled.value) return
    overrides.set(slot.id, amount)
    if (playing.value) {
      previewDeckFilter(slot.id, amount)
      if (armed.value) {
        const beat = slot.beat()
        const take = takes.get(slot.id) ?? {
          last: beat,
          record: recordDeckFilter(beat, slot.length)
        }
        take.last = beat
        take.record.write(beat, amount)
        takes.set(slot.id, take)
      }
    } else {
      pending.set(slot.id, { beat: slot.beat(), length: slot.length, amount })
      clearTimeout(timer)
      timer = setTimeout(commit, 250)
    }
  }
  function clear() {
    clearTimeout(timer)
    for (const id of overrides.keys()) previewDeckFilter(id)
    overrides.clear()
    takes.clear()
    recorded.clear()
    pending.clear()
  }
  watch(
    mix.playheadSec,
    (now, prev) => {
      if (!overrides.size || !playing.value) return
      for (const id of overrides.keys()) {
        const slot = geometry.value.find((s) => s?.id === id)
        const take = takes.get(id)
        if (!slot || now < prev || now - prev > 0.75) release(id)
        else if (take) take.last = slot.beat()
      }
    },
    { flush: 'sync' }
  )
  watch(
    playing,
    (is, was) => {
      if (is && pending.size) void commit()
      if (!is && was && !armed.value) clear()
    },
    { flush: 'sync' }
  )
  watch(
    armed,
    (on, was) => {
      if (!on && was) void commit()
      else if (on) {
        if (pending.size) void commit()
        else clear()
      }
    },
    { flush: 'sync' }
  )
  watch(mix.mixtapePlaylistId, clear, { flush: 'sync' })
  let closing = false
  function beforeClose(event: BeforeUnloadEvent) {
    if (!saving.value && !pending.size && !recorded.size && !takes.size) return
    event.preventDefault()
    event.returnValue = false
    if (closing) return
    closing = true
    if (!saving.value)
      void commit().then(() => {
        if (closing) window.close()
      })
  }
  watch(saving, (on) => {
    if (!on && closing) {
      closing = false
      window.close()
    }
  })
  window.addEventListener('beforeunload', beforeClose)
  onScopeDispose(() => {
    window.removeEventListener('beforeunload', beforeClose)
    clear()
  })
  return { disabled, value, write }
}
