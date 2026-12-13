import { TIMELINE_SIDE_PADDING_PX } from './constants'
import { computed, ref, watch } from 'vue'
import type { MarkerColor, StudioMarker, StudioMarkerEdit } from '@shared/mixtapeStudioMarkers'
import type { useMixtape } from '../useMixtape'
import type { MixtapeGainEnvelopeEditor } from './useGainEnvelopeEditor'

export function useStudioMarkers(
  mix: ReturnType<typeof useMixtape>,
  pushUndo: MixtapeGainEnvelopeEditor['pushExternalUndoStep'],
  notify: (message: string) => void
) {
  const items = ref<StudioMarker[]>([])
  const busy = ref(false),
    ready = ref(false)
  let revision = 0
  const channel = 'mixtape:studio-markers'
  async function load(project: string) {
    const token = ++revision
    items.value = []
    ready.value = false
    busy.value = false
    if (!project) return
    try {
      const markers: StudioMarker[] = await window.electron.ipcRenderer.invoke(channel, {
        playlistId: project
      })
      if (token === revision) {
        items.value = markers
        ready.value = true
      }
    } catch (error) {
      console.error('[mixtape] could not load project markers', error)
      if (token === revision) notify(mix.t('mixtape.studio.markerFailed'))
    }
  }
  watch(mix.mixtapePlaylistId, load, { immediate: true, flush: 'sync' })
  async function edit(before: StudioMarker | null, after: StudioMarker | null) {
    const token = revision,
      project = mix.mixtapePlaylistId.value
    if (
      !project ||
      (before &&
        after &&
        before.sec === after.sec &&
        before.name === after.name &&
        before.color === after.color)
    )
      return
    async function apply(patch: StudioMarkerEdit) {
      if (revision !== token || busy.value || !ready.value) return false
      busy.value = true
      try {
        const next = await window.electron.ipcRenderer.invoke(channel, {
          playlistId: project,
          edit: JSON.parse(JSON.stringify(patch))
        })
        if (revision !== token) return false
        items.value = next
        return true
      } catch (error) {
        console.error('[mixtape] could not save project marker', error)
        if (revision === token) {
          notify(mix.t('mixtape.studio.markerFailed'))
          await load(project)
        }
        return false
      } finally {
        if (token === revision) busy.value = false
      }
    }
    if (await apply({ before, after })) {
      pushUndo(
        () => apply({ before: after, after: before }),
        () => apply({ before, after })
      )
      return true
    }
    return false
  }
  const atCursor = () => Math.max(0, Number(mix.playheadSec.value.toFixed(4)))
  function add(name: string, color: MarkerColor, sec = atCursor()) {
    let index = items.value.length + 1
    const label = () => mix.t('mixtape.studio.markerNumber', { n: index })
    while (items.value.some((item) => item.name === label())) index++
    return edit(null, { id: crypto.randomUUID(), sec, color, name: name.trim() || label() })
  }
  async function generateFromTracks(color: MarkerColor = 'blue') {
    const layout = mix.laneTracks.value
      .flat()
      .slice()
      .sort((a, b) => a.startSec - b.startSec || a.track.mixOrder - b.track.mixOrder)
    let created = 0
    for (const item of layout) {
      const sec = Math.max(0, Number(item.startSec.toFixed(4)))
      if (items.value.some((existing) => Math.abs(existing.sec - sec) < 0.5)) continue
      const title = mix.resolveTrackTitle(item.track)
      const label = [item.track.artist?.trim(), title].filter(Boolean).join(' - ') || title
      const ok = await edit(null, { id: crypto.randomUUID(), sec, color, name: label })
      if (ok) created += 1
    }
    return created
  }
  function jump(marker: StudioMarker) {
    if (marker.sec <= mix.timelineDurationSec.value) mix.transitionAudio.seek(marker.sec)
  }
  // A single click seeks immediately and can scroll the timeline before the second click.
  let firstClickSec = 0
  let secondClick = false
  function rulerDown(event: MouseEvent) {
    secondClick = event.detail === 2
    if (secondClick) return
    const left = (event.currentTarget as HTMLElement).getBoundingClientRect().left
    const x = event.clientX - left + mix.timelineScrollLeft.value - TIMELINE_SIDE_PADDING_PX
    firstClickSec = Math.max(
      0,
      Math.min(mix.timelineDurationSec.value, x / mix.resolveSampleTimelineScale())
    )
  }
  function rulerRelease(event: PointerEvent) {
    if (secondClick && event.isPrimary && event.button === 0) {
      secondClick = false
      mix.rulerNavigation.pointercancel(event)
    }
  }
  const visible = computed(() =>
    items.value.flatMap((marker) => {
      const left =
        TIMELINE_SIDE_PADDING_PX +
        marker.sec * mix.resolveSampleTimelineScale() -
        mix.timelineScrollLeft.value
      return marker.sec <= mix.timelineDurationSec.value &&
        left >= 0 &&
        left < mix.timelineViewportWidth.value
        ? [{ marker, left }]
        : []
    })
  )
  return {
    items,
    visible,
    ready,
    busy,
    add,
    generateFromTracks,
    edit,
    jump,
    atCursor,
    rulerDown,
    rulerRelease,
    rulerTime: () => firstClickSec,
    reload: () => load(mix.mixtapePlaylistId.value)
  }
}
