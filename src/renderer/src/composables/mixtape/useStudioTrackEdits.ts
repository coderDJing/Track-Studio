import { trimTimeGaps } from './studioTimeGap'
import { type Ref } from 'vue'
import {
  cutRangeChanges,
  repeatRangeChanges,
  type StudioLoop,
  reverseStudioEdit,
  planStudioLocks,
  type StudioEdit
} from '@shared/mixtapeStudioEdits'
import {
  DEFAULT_UI_SPLICE_XFADE_MS,
  isTrackGap,
  normalizeTrackCuts
} from '@shared/mixtapeTrackCuts'
import { lockedMixSpans } from '@shared/mixtapePositionLocks'
import type { useMixtape } from '../useMixtape'
import type { MixtapeGainEnvelopeEditor } from './useGainEnvelopeEditor'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import {
  buildMixtapeTrackLoopSections,
  resolveMixtapeTrackLoopTileSections,
  normalizeMixtapeTrackLoopSegments
} from './mixtapeTrackLoop'
import { createTrackTimeMap } from './trackTimeMapFactory'
import type { TimelineTrackLayout } from './types'

export function planTrackCut(
  runtime: ReturnType<typeof buildTrackRuntimeTempoSnapshot>,
  start: number,
  end: number,
  xfadeMs?: number
) {
  const input = runtime.timeMapInput
  const base = createTrackTimeMap({
    ...input,
    localCuts: undefined,
    loopSegments: undefined,
    loopSegment: undefined
  })
  const sections = buildMixtapeTrackLoopSections(
    runtime.baseDurationSec,
    input.loopSegments ?? input.loopSegment,
    input.localCuts
  )
  return normalizeTrackCuts([
    ...trimTimeGaps(runtime.track.studioCuts ?? [], start, end),
    ...sections.flatMap((s) => {
      const first = Math.max(s.displayStartSec, start),
        last = Math.min(s.displayEndSec, end)
      if (last <= first) return []
      return [
        {
          startSec: base.mapLocalToSource(s.baseStartSec + first - s.displayStartSec),
          endSec: base.mapLocalToSource(s.baseStartSec + last - s.displayStartSec),
          pass: s.repeatIndex,
          ...(typeof xfadeMs === 'number' && xfadeMs > 0 ? { xfadeMs } : {})
        }
      ]
    })
  ])
}

export function planStudioRepeat(
  runtime: ReturnType<typeof buildTrackRuntimeTempoSnapshot>,
  start: number,
  end: number
) {
  const { timeMapInput, baseDurationSec } = runtime
  const loops = normalizeMixtapeTrackLoopSegments(
    timeMapInput.loopSegments ?? timeMapInput.loopSegment,
    baseDurationSec
  )
  const parts = resolveMixtapeTrackLoopTileSections({
    localStartSec: start,
    localEndSec: end,
    baseDurationSec,
    loopSegments: loops,
    cuts: timeMapInput.localCuts
  })
  if (parts.length !== 1) return
  const [part] = parts
  const { baseStartSec: startSec, baseEndSec: endSec } = part
  if (Math.abs(endSec - startSec - (end - start)) > 0.0002 || endSec - startSec < 0.0002) return
  const existing = loops.find((s) => s.startSec === startSec && s.endSec === endSec)
  if (!existing && part.loopKey) return
  const count = existing?.repeatCount ?? 0
  if (count >= 32) return
  const next: StudioLoop = { startSec, endSec, repeatCount: count + 1 }
  const after = [...loops.filter((row) => row !== existing), next].sort(
    (a, b) => a.startSec - b.startSec
  )
  const insert = Number((end + (count - part.repeatIndex) * (end - start)).toFixed(4))
  const ranges = repeatRangeChanges(runtime.track, start, end, insert)
  if (!ranges) return
  return { loops, after, ranges, insert }
}

export function useStudioTrackEdits(
  mix: ReturnType<typeof useMixtape>,
  editor: MixtapeGainEnvelopeEditor,
  busy: Ref<boolean>,
  unavailable: () => boolean,
  stop: () => void,
  notify: (msg: string) => void
) {
  async function commit(edit: StudioEdit) {
    const playlistId = mix.mixtapePlaylistId.value
    async function apply(change: StudioEdit) {
      if (!playlistId || playlistId !== mix.mixtapePlaylistId.value || busy.value || unavailable())
        return false
      busy.value = true
      try {
        if (change.kind === 'cut') {
          await Promise.all([
            editor.flushPendingMixEnvelopePersist(),
            editor.flushPendingVolumeMutePersist()
          ])
          if (playlistId !== mix.mixtapePlaylistId.value) return false
          stop()
        }
        await window.electron.ipcRenderer.invoke('mixtape:apply-studio-edit', {
          playlistId,
          edit: JSON.parse(JSON.stringify(change))
        })
        if (playlistId !== mix.mixtapePlaylistId.value) return false
        if (change.kind === 'cut') {
          const track = mix.tracks.value.find((t) => t.id === change.id)
          if (track) {
            Object.assign(track, change.after.ranges)
            track.studioCuts = change.after.cuts
            if (change.after.loops) {
              track.loopSegments = change.after.loops.length ? change.after.loops : undefined
              track.loopSegment = change.after.loops[0]
            }
            track.mixOutSec = change.after.mixOutSec ?? undefined
          }
          mix.clearTimelineLayoutCache()
          mix.updateTimelineWidth(false)
          mix.scheduleTimelineDraw()
          mix.scheduleFullPreRender()
          mix.scheduleWorkerPreRender()
        } else {
          for (const row of change.rows) {
            const track = mix.tracks.value.find((t) => t.id === row.id)
            if (track) track.positionLockIds = row.after
          }
        }
        return true
      } catch (error) {
        console.error('[mixtape] could not save studio edit', error)
        if (playlistId === mix.mixtapePlaylistId.value) notify(mix.t('mixtape.studio.editFailed'))
        return false
      } finally {
        busy.value = false
      }
    }
    if (!(await apply(edit))) return false
    editor.pushExternalUndoStep(
      () => apply(reverseStudioEdit(edit)),
      () => apply(edit)
    )
    return true
  }
  async function splice(item: TimelineTrackLayout, start: number, end: number, repeat = false) {
    const track = item.track,
      duration = mix.resolveTrackDurationSeconds(track)
    end = Math.min(duration, end)
    if (!(end > start && start >= 0)) return false
    if (!repeat && duration - (end - start) < 0.05) {
      notify(mix.t('mixtape.studio.cutEntire'))
      return false
    }
    const members = mix.laneTracks.value.flat().map((i) => ({
      id: i.track.id,
      start: i.startSec,
      end: i.startSec + mix.resolveTrackDurationSeconds(i.track),
      positionLockIds: i.track.positionLockIds
    }))
    if (
      lockedMixSpans(members).some(
        (s) =>
          s.end > s.start && s.start < item.startSec + duration && item.startSec + start < s.end
      )
    ) {
      notify(mix.t('mixtape.studio.cutLocked'))
      return false
    }
    const runtime = buildTrackRuntimeTempoSnapshot({
      track,
      sourceDurationSec: mix.resolveTrackSourceDurationSeconds(track)
    })
    if (repeat) {
      const plan = planStudioRepeat(runtime, start, end)
      if (!plan || plan.insert > duration + 0.0002) {
        notify(mix.t('mixtape.studio.repeatConflict'))
        return false
      }
      const cuts = track.studioCuts ?? []
      const mixOutSec = track.mixOutSec ?? null
      return commit({
        kind: 'cut',
        id: track.id,
        before: { cuts, mixOutSec, loops: plan.loops, ranges: plan.ranges.before },
        after: {
          cuts,
          mixOutSec: mixOutSec === null ? null : Number((mixOutSec + end - start).toFixed(4)),
          loops: plan.after,
          ranges: plan.ranges.after
        },
        positionLockIds: [...(track.positionLockIds ?? [])]
      })
    }
    const existingXfade = (track.studioCuts ?? []).find((c) => !isTrackGap(c))?.xfadeMs
    const chosenXfade = existingXfade !== undefined ? existingXfade : DEFAULT_UI_SPLICE_XFADE_MS
    const cuts = planTrackCut(runtime, start, end, chosenXfade)
    const ranges = cutRangeChanges(track, start, end)
    const before = {
      ranges: ranges.before,
      cuts: track.studioCuts ?? [],
      mixOutSec: track.mixOutSec ?? null
    }
    return commit({
      kind: 'cut',
      id: track.id,
      before,
      after: {
        ranges: ranges.after,
        cuts,
        mixOutSec:
          before.mixOutSec === null ? null : Number((before.mixOutSec - (end - start)).toFixed(4))
      },
      positionLockIds: [...(track.positionLockIds ?? [])]
    })
  }
  function setSpliceCrossfade(trackId: string, xfadeMs: number) {
    const track = mix.tracks.value.find((t) => t.id === trackId)
    if (!track || !track.studioCuts?.some((c) => !isTrackGap(c))) return Promise.resolve(false)
    const beforeCuts = normalizeTrackCuts(track.studioCuts)
    const afterCuts = normalizeTrackCuts(
      beforeCuts.map((c) =>
        isTrackGap(c)
          ? c
          : xfadeMs > 0
            ? { startSec: c.startSec, endSec: c.endSec, pass: c.pass, xfadeMs }
            : { startSec: c.startSec, endSec: c.endSec, pass: c.pass }
      )
    )
    if (JSON.stringify(beforeCuts) === JSON.stringify(afterCuts)) return Promise.resolve(false)
    const mixOutSec = track.mixOutSec ?? null
    return commit({
      kind: 'cut',
      id: track.id,
      before: { cuts: beforeCuts, mixOutSec, ranges: {} },
      after: { cuts: afterCuts, mixOutSec, ranges: {} },
      positionLockIds: [...(track.positionLockIds ?? [])]
    })
  }
  function locks(pairs: [string, string][], lock: boolean) {
    const rows = planStudioLocks(pairs, mix.tracks.value, lock)
    if (rows.length) return commit({ kind: 'locks', rows })
  }
  return {
    splice,
    setSpliceCrossfade,
    locks,
    duplicate: (item: TimelineTrackLayout, start: number, end: number) =>
      splice(item, start, end, true)
  }
}
