import { computed, onMounted, onUnmounted, ref, shallowRef, watch, type ComputedRef } from 'vue'
import type {
  ReplacementCommand,
  ReplacementPreview,
  ReplacementEvent
} from '@shared/mixtapeReplacement'
import type { useMixtape } from '../useMixtape'
import type { useMixtapePageUi } from './useMixtapePageUi'
import { hasStemRangeEdits } from '@shared/mixtapeVocalOnly'
import { parseSnapshot } from './mixtapeTrackSnapshot'
import { hasStudioStemAssets, hasStudioStemAutomation } from './mixtapeStudioStem'
import type { TransitionDirectoryRow } from './transitionDirectory'

export function useStudioReplacement(
  mix: ReturnType<typeof useMixtape>,
  ui: ReturnType<typeof useMixtapePageUi>,
  rows: ComputedRef<TransitionDirectoryRow[]>,
  selectTransition: (row: TransitionDirectoryRow) => void,
  notify: (s: string) => void
) {
  const preview = shallowRef<ReplacementPreview>(),
    token = ref(''),
    busy = ref(false)
  const ipc = window.electron.ipcRenderer
  const send = (cmd: ReplacementCommand) => ipc.invoke('mixtape:studio-replacement', cmd)
  const error = () => notify(mix.t('mixtape.studio.replacement.failed'))
  const plan = computed(() => {
    const p = preview.value
    if (!p || p.playlistId !== mix.mixtapePlaylistId.value) return
    const item = mix.laneTracks.value.flat().find((i) => i.track.id === p.itemId)
    if (!item) return
    const start = item.startSec
    const old = mix.resolveTrackDurationSeconds({ ...item.track, startSec: start })
    const track = {
      ...parseSnapshot(
        {
          id: p.itemId,
          filePath: p.filePath,
          infoJson: p.infoJson,
          canonicalGrid: p.grid,
          mixOrder: item.track.mixOrder
        },
        0,
        p.title
      ),
      startSec: start,
      mixOutSec: undefined as number | undefined
    }
    const limit = Math.min(old, mix.resolveTrackDurationSeconds(track))
    track.mixOutSec = limit
    const relevant = rows.value.filter((row) => row.items.some((i) => i.track.id === p.itemId))
    const side = (incoming: boolean) => {
      const group = relevant.filter((row) => {
        const idx = row.items.findIndex((i) => i.track.id === p.itemId)
        return incoming ? idx > 0 : idx < row.items.length - 1
      })
      const row = incoming ? group[0] : group.at(-1)
      const missing = Math.max(0, ...group.map((r) => r.end - start - limit))
      return { row, missing: missing > 0.001 ? missing : 0 }
    }
    const entry = side(true),
      exit = side(false)
    const needsStems =
      (mix.mixtapeMixMode.value === 'stem' ||
        hasStudioStemAutomation(track) ||
        hasStemRangeEdits(track)) &&
      !hasStudioStemAssets(track)
    const linkedSamples = mix.sampleClips.clips.value.filter(
      (clip) => !clip.externalSource && clip.trackId === p.itemId
    ).length
    const oldBpmNum = Number(item.track.originalBpm ?? item.track.bpm)
    const newBpmNum = Number(track.originalBpm ?? track.bpm)
    const bpmSummary =
      Number.isFinite(oldBpmNum) && oldBpmNum > 0 && Number.isFinite(newBpmNum) && newBpmNum > 0
        ? `${mix.formatTrackBpm(oldBpmNum)} → ${mix.formatTrackBpm(newBpmNum)} BPM`
        : Number.isFinite(newBpmNum) && newBpmNum > 0
          ? `${mix.formatTrackBpm(newBpmNum)} BPM`
          : ''
    const oldKey = mix.formatArrangementKey(item.track)
    const newKey = mix.formatArrangementKey(track)
    const keySummary = oldKey && newKey ? `${oldKey} → ${newKey}` : newKey || oldKey || ''
    return {
      p,
      linkedSamples,
      track,
      bpmSummary,
      keySummary,
      limit,
      start,
      entry,
      exit,
      needsStems,
      allowed: limit > 0 && !entry.missing && !exit.missing && !needsStems
    }
  })
  const flush = () =>
    Promise.all([
      ui.envelopeEditor.flushPendingMixEnvelopePersist(),
      ui.envelopeEditor.flushPendingVolumeMutePersist()
    ])
  function clear() {
    if (ui.audition.session.value?.trackOverrides) ui.audition.close()
    preview.value = undefined
    token.value = ''
  }
  function onEvent(_event: unknown, event: ReplacementEvent) {
    if (event.kind === 'preview' && event.preview.playlistId === mix.mixtapePlaylistId.value) {
      token.value = event.preview.token
      preview.value = event.preview
    } else if (event.kind === 'cancel' && event.token === token.value) clear()
  }
  async function cancel() {
    const id = token.value
    if (!id) return
    clear()
    await send({ action: 'cancel', token: id }).catch(error)
  }
  async function start(itemId: string) {
    if (busy.value || mix.outputRunning.value || ui.projectGainBusy.value) return
    busy.value = true
    try {
      await cancel()
      ui.audition.close()
      const playlistId = mix.mixtapePlaylistId.value
      await flush()
      if (playlistId !== mix.mixtapePlaylistId.value) return
      const id = await send({ action: 'start', playlistId, itemId })
      if (typeof id !== 'string') {
        error()
        return
      }
      if (playlistId === mix.mixtapePlaylistId.value) token.value = id
      else await send({ action: 'cancel', token: id })
    } catch {
      error()
    } finally {
      busy.value = false
    }
  }
  function listen(which: 'entry' | 'exit') {
    const data = plan.value,
      row = data?.[which].row
    if (!data || !row || data.needsStems || data[which].missing) return
    const session = ui.audition.session.value
    if (session?.trackOverrides && session.start === row.start && session.end === row.end) {
      ui.audition.close()
      return
    }
    selectTransition(row)
    ui.audition.open(row, (row.start + row.end) / 2, {
      fullLength: true,
      source: 'songOrder',
      trackOverrides: new Map([[data.p.itemId, data.track]])
    })
  }
  function hearing(which: 'entry' | 'exit') {
    const row = plan.value?.[which].row,
      session = ui.audition.session.value
    return !!session?.trackOverrides && session.start === row?.start && session.end === row.end
  }
  async function apply() {
    const initial = plan.value
    if (!initial?.allowed || busy.value) return
    const { p } = initial
    async function persist(action: 'apply' | 'undo' | 'redo') {
      if (
        busy.value ||
        mix.outputRunning.value ||
        ui.projectGainBusy.value ||
        mix.mixtapePlaylistId.value !== p.playlistId
      )
        return false
      busy.value = true
      ui.projectGainBusy.value = true
      try {
        await flush()
        if (mix.mixtapePlaylistId.value !== p.playlistId || mix.outputRunning.value) return false
        const data = plan.value
        if (action === 'apply' && (!data?.allowed || data.p.token !== p.token)) return false
        const ok = await send(
          action === 'apply'
            ? { action, token: p.token, limit: data!.limit, start: data!.start }
            : { action, token: p.token }
        )
        if (!ok) {
          error()
          return false
        }
        const resume = mix.transportPlaying.value || mix.transportDecoding.value
        ui.audition.close()
        if (resume) mix.handleTransportStop()
        if (action === 'apply') clear()
        await mix.refreshStudioSources()
        mix.clearTimelineLayoutCache()
        mix.updateTimelineWidth(false)
        mix.scheduleTimelineDraw()
        if (resume && mix.mixtapePlaylistId.value === p.playlistId)
          void mix.startTransportFrom(mix.playheadSec.value)
        return true
      } catch {
        error()
        return false
      } finally {
        busy.value = false
        ui.projectGainBusy.value = false
      }
    }
    if (await persist('apply'))
      ui.pushExternalUndoStep(
        () => persist('undo'),
        () => persist('redo')
      )
  }
  onMounted(() => ipc.on('mixtape:studio-replacement', onEvent))
  watch(mix.mixtapePlaylistId, () => void cancel())
  onUnmounted(() => {
    ipc.removeListener('mixtape:studio-replacement', onEvent)
    void cancel()
  })
  return { start, listen, hearing, plan, apply, cancel, busy }
}
