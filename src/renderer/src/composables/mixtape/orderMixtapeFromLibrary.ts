import { arrangementLayoutKey, arrangementTempoKey } from '@shared/mixtapeArrangement'
import { defaultMixtapeOrderOptions, expandMixtapeGroupDrop } from '@shared/mixtapeHarmonicOrder'
import type { MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import { normalizeMixtapeLaneCount } from './constants'
import { resolveMixtapeAudioFirstBeatSec } from './mixtapeAudioGridBasis'
import { buildDefaultMixtapeGlobalBpmEnvelopeSnapshot } from './mixtapeGlobalTempoModel'
import { parseSnapshot } from './mixtapeTrackSnapshot'
import { studioInitialPlacement } from './studioInitialPlacement'
import { planStudioOrder } from './studioOrderPlan'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import type { MixtapeRawItem, MixtapeTrack, MixtapeProjectBpmEnvelopeSnapshot } from './types'

export async function orderMixtapeFromLibrary(
  playlistId: string,
  beforeIds: string[],
  orderedIds: string[],
  movingIds: string[]
) {
  const ipc = window.electron.ipcRenderer
  const project: { items: MixtapeRawItem[]; laneCount?: number; studio: boolean } =
    await ipc.invoke('mixtape:list', { playlistId, readOnly: true })
  if (
    beforeIds.length !== project.items.length ||
    project.items.some((item, i) => item.id !== beforeIds[i])
  )
    throw Error('MIXTAPE_ORDER_CHANGED')
  if (!project.studio) {
    const { updated } = await ipc.invoke('mixtape:reorder', { playlistId, orderedIds })
    if (updated !== beforeIds.length) throw Error('MIXTAPE_ORDER_CHANGED')
    return
  }
  const [stored, clips]: [MixtapeProjectBpmEnvelopeSnapshot, MixtapeSampleClip[]] =
    await Promise.all([
      ipc.invoke('mixtape:project:get-bpm-envelope', { playlistId }),
      ipc.invoke('mixtape:sample-clips', { playlistId })
    ])
  const tracks = project.items.map((row, i) => parseSnapshot(row, i, ''))
  const duration: Record<string, number> = {}
  for (const track of tracks) {
    duration[track.id] =
      track.durationSec ?? (await ipc.invoke('mixtape:sample-file-duration', track.filePath))
    if (!(duration[track.id] > 0)) throw Error('MIXTAPE_ORDER_FILE_MISSING')
  }
  const sourceDurationOf = (track: MixtapeTrack) => duration[track.id]
  const persisted =
    stored.bpmEnvelope.length >= 2 && stored.bpmEnvelopeDurationSec > 0 ? stored : null
  const before =
    persisted ??
    buildDefaultMixtapeGlobalBpmEnvelopeSnapshot({
      tracks,
      resolveTrackSourceDurationSeconds: sourceDurationOf,
      resolveTrackDurationSeconds: (track) =>
        buildTrackRuntimeTempoSnapshot({
          track,
          sourceDurationSec: sourceDurationOf(track),
          previewClock: stored
        }).durationSec,
      resolveTrackFirstBeatSeconds: (track) =>
        buildTrackRuntimeTempoSnapshot({
          track,
          sourceDurationSec: sourceDurationOf(track),
          previewClock: stored
        }).timeMap.mapSourceToLocal(resolveMixtapeAudioFirstBeatSec(track))
    })
  const placement = studioInitialPlacement(
    tracks,
    before,
    persisted,
    sourceDurationOf,
    new Set(clips.map((clip) => clip.trackId).filter(Boolean))
  )
  const tempo = placement?.snapshot ?? before
  const lanes = normalizeMixtapeLaneCount(project.laneCount)
  const layout = (placement?.tracks ?? tracks).map((track, i) => ({
    track,
    startSec: track.startSec ?? 0,
    laneIndex: track.laneIndex ?? i % lanes,
    startX: 0,
    width: 0
  }))
  const manualPlan = (ids: string[]) =>
    planStudioOrder({
      layout,
      lanes,
      tempo,
      duration,
      mode: 'manual',
      manualIds: ids,
      options: defaultMixtapeOrderOptions
    })
  let plan = manualPlan(orderedIds)
  if (plan.staleOrder) {
    const grouped = expandMixtapeGroupDrop(plan.rows, orderedIds, movingIds)
    if (!grouped) throw Error('MIXTAPE_ORDER_CHANGED')
    plan = manualPlan(grouped)
    if (plan.staleOrder) throw Error('MIXTAPE_ORDER_LOCKED')
  }
  if (plan.unsafeTempo) throw Error('MIXTAPE_ORDER_TEMPO')
  if (!plan.changed) return
  const setup = placement?.snapshot
    ? {
        ...placement.snapshot,
        entries: placement.entries,
        gridPhaseOffsetSec: placement.snapshot.gridPhaseOffsetSec ?? 0,
        expectedTempo: arrangementTempoKey(stored),
        expectedLayout: arrangementLayoutKey(
          tracks.map((t) => ({
            ...t,
            startSec: t.startSec ?? 0,
            positionLockIds: t.positionLockIds ?? []
          }))
        )
      }
    : undefined
  await ipc.invoke('mixtape:sample-clips', {
    playlistId,
    before: clips,
    after: clips,
    setup,
    transition: plan.change.transition,
    order: plan.change.order,
    positions: plan.change.positions,
    orderClock: { before: setup ?? stored, after: tempo }
  })
}
