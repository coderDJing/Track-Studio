import { computed, onMounted, onScopeDispose, watch, type Ref } from 'vue'
import type { useMixtape } from '../useMixtape'
import type { useMixtapeStudioUi } from './useMixtapeStudioUi'
import type { useTransitionAudition } from './useTransitionAudition'

export function useStudioListening(
  mix: ReturnType<typeof useMixtape>,
  studio: ReturnType<typeof useMixtapeStudioUi>,
  audition: ReturnType<typeof useTransitionAudition>,
  selectedId: Readonly<Ref<string>>
) {
  const { laneMonitor, playheadSec } = mix
  const session = audition.session
  const solo = computed(() =>
    session.value ? audition.trackSolo.value : laneMonitor.trackSolo.value
  )
  const rows = computed(() => {
    const ids = session.value?.trackIds
    return studio.trackOrder.rows.value.filter(
      (row) => row.end > row.start && (!ids || ids.includes(row.id))
    )
  })
  const target = computed(() => {
    const id = solo.value?.id ?? selectedId.value
    const selected = rows.value.find((row) => row.id === id)
    if (solo.value || mix.arrangementSelection.value.has(id) || session.value)
      return selected ?? rows.value[0]
    return (
      rows.value.find((row) => row.start <= playheadSec.value && row.end > playheadSec.value) ??
      selected
    )
  })
  const blocked = computed(
    () =>
      !target.value ||
      mix.outputRunning.value ||
      studio.recorder.armed.value ||
      studio.recorder.busy.value ||
      !!session.value?.trackOverrides ||
      !!audition.soloEffect.value ||
      audition.reviewing.value ||
      (!!session.value && !audition.ready.value)
  )
  function listen(row: typeof target.value, dry: boolean) {
    if (blocked.value || !row) return
    if (session.value) {
      audition.selectTrack(row.id, dry)
      return
    }
    const playing = mix.transportPlaying.value || mix.transportDecoding.value
    const here = playheadSec.value
    laneMonitor.selectTrack(row.id, dry)
    if (here < row.start || here >= row.end) mix.transitionAudio.seek(row.start)
    if (!playing) void mix.startTransportFrom(playheadSec.value)
  }
  function clear() {
    if (session.value) audition.selectTrack(null)
    else laneMonitor.selectTrack(null)
  }
  function toggle() {
    if (solo.value) clear()
    else listen(target.value, false)
  }
  function toggleTrackSolo(id: string) {
    if (solo.value?.id === id) {
      clear()
      return
    }
    const row = rows.value.find((entry) => entry.id === id)
    if (row) listen(row, false)
  }
  function bypass() {
    listen(target.value, !solo.value?.dry)
  }
  function cycle() {
    if (rows.value.length < 2) return
    const index = rows.value.findIndex((row) => row.id === target.value?.id)
    listen(rows.value[(index + 1) % rows.value.length], !!solo.value?.dry)
  }
  const inOverlap = computed(() => !!session.value?.trackIds.length)
  const deckTrack = (lane: number) => {
    const current = studio.recorder.slots.value[lane]?.track.id
    return (
      rows.value.find((row) => row.id === current) ??
      (inOverlap.value ? rows.value.find((row) => row.item.laneIndex === lane) : undefined)
    )
  }
  function bypassDeck(lane: number) {
    const row = deckTrack(lane)
    if (!row) return
    if (solo.value?.id === row.id && solo.value.dry) clear()
    else listen(row, true)
  }
  function dimmed(id: string, lane: number) {
    if (solo.value) return solo.value.id !== id
    return (
      laneMonitor.mutedTracks.value.has(id) || (!session.value && !laneMonitor.isLaneAudible(lane))
    )
  }
  const canMute = computed(
    () =>
      !studio.recorder.armed.value &&
      !studio.recorder.busy.value &&
      !mix.outputRunning.value &&
      !audition.soloEffect.value &&
      !audition.reviewing.value &&
      !session.value?.trackOverrides &&
      !solo.value
  )
  function toggleMute(id: string) {
    if (!canMute.value) return
    laneMonitor.toggleTrackMute(id)
    if (session.value && (session.value.source === 'region' || session.value.trackIds.includes(id)))
      audition.refreshMaster(true)
  }
  function toggleDeck(lane: number) {
    const row = deckTrack(lane)
    if (solo.value && target.value?.item.laneIndex === lane) clear()
    else listen(row, !!solo.value?.dry)
  }
  watch(
    [playheadSec, mix.transportPlaying, mix.transportDecoding, rows],
    ([time, playing, decoding]) => {
      if (!laneMonitor.trackSolo.value || decoding) return
      const row = target.value
      if (!playing || !row || time < row.start || time >= row.end) laneMonitor.selectTrack(null)
    }
  )
  function keydown(event: KeyboardEvent) {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      (event.code !== 'KeyS' && (event.shiftKey || !['KeyA', 'KeyM'].includes(event.code))) ||
      blocked.value ||
      document.querySelector('[aria-modal="true"], .dialog-visible, :popover-open') ||
      (event.target instanceof Element &&
        event.target.closest(
          'input,textarea,select,[contenteditable="true"],[role="dialog"],[role="combobox"]'
        ))
    )
      return
    event.preventDefault()
    if (event.repeat) return
    if (event.code === 'KeyM' && target.value) toggleMute(target.value.id)
    else if (event.code === 'KeyA') bypass()
    else if (event.shiftKey) cycle()
    else toggle()
  }
  onMounted(() => window.addEventListener('keydown', keydown))
  onScopeDispose(() => window.removeEventListener('keydown', keydown))
  return {
    solo,
    target,
    blocked,
    toggle,
    toggleTrackSolo,
    cycle,
    bypass,
    inOverlap,
    deckTrack,
    toggleDeck,
    bypassDeck,
    dimmed,
    toggleMute,
    canMute,
    muted: laneMonitor.mutedTracks,
    canCycle: computed(() => rows.value.length > 1),
    soloLane: computed(() => (solo.value ? target.value?.item.laneIndex : undefined))
  }
}
