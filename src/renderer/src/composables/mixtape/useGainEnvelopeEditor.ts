import type { StemRangeChange } from '@shared/mixtapeVocalOnly'
import { readFilterOuts } from '@shared/mixtapeFilterOut'
import { readEchoOuts, isExitEffect, type ExitEffect } from '@shared/mixtapeEchoOut'
import {
  presetEnvelope,
  type TransitionPair,
  type TransitionRange,
  type HandoffStyle,
  type HandoffLane
} from './transitionPresets'
import { resetTransitionEnvelope, type TransitionFadeParam } from './transitionFadeReset'
import { applyStemSwapToEnvelope, type StemSwapTarget } from './stemSwapPreset'
import { moveStemCut, type StemHandoff } from './stemHandoff'
import {
  isCurveHandoff,
  handoffEdgeBounds,
  moveLinkedFade,
  type CurveHandoff,
  type HandoffEdge
} from './curveHandoff'
import type { ComparisonEdit } from './transitionCurveSwitch'
import { GRID_BEAT_LINE_ZOOM } from './constants'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import { computed, ref, shallowRef, watch } from 'vue'
import {
  MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM,
  MIXTAPE_STEM_SEGMENT_PARAMS,
  normalizeMixEnvelopePoints
} from './gainEnvelope'
import {
  buildEnvelopeRangeShape,
  cloneEnvelope,
  type EnvelopeRangeShape
} from './gainEnvelopeEditing'
import { resolveVolumeMuteSegmentMasks, toggleVolumeMuteIntervals } from './gainEnvelopeEditorGrid'
import { buildStemEnvelopeBySegments } from './gainEnvelopeStemSegments'
import { createGainEnvelopeTrackStateModule } from './gainEnvelopeTrackState'
import { createGainEnvelopePersistModule } from './gainEnvelopePersist'
import { createGainEnvelopeHistory } from './gainEnvelopeHistory'
import { createGainEnvelopeInteraction } from './gainEnvelopeInteraction'
import { createGainEnvelopeMuteInteraction } from './gainEnvelopeMuteInteraction'
import { normalizeVolumeMuteSegments } from './volumeMuteSegments'
import type {
  StemEnvelopeSnapshot,
  CreateMixtapeGainEnvelopeEditorParams,
  MixParamUndoEntry
} from './gainEnvelopeEditorTypes'
import type {
  MixtapeWaveformStemId,
  MixtapeEnvelopeParamId,
  MixtapeGainPoint,
  MixtapeMuteSegment,
  TimelineTrackLayout
} from './types'

type TimelineHandoff = StemHandoff | CurveHandoff

export const createMixtapeGainEnvelopeEditor = (params: CreateMixtapeGainEnvelopeEditorParams) => {
  const stems = new Set<MixtapeEnvelopeParamId>(MIXTAPE_STEM_SEGMENT_PARAMS)
  const state = createGainEnvelopeTrackStateModule({
    tracks: params.tracks,
    resolveRenderZoom: () => Number(params.renderZoomLevel.value) || 0,
    resolveTrackDurationSeconds: params.resolveTrackDurationSeconds,
    resolveTrackSourceDurationSeconds: params.resolveTrackSourceDurationSeconds,
    isStemSegmentParam: (param) => stems.has(param)
  })
  const persist = createGainEnvelopePersistModule()
  const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right)
  const updatePoints = (
    param: MixtapeEnvelopeParamId,
    id: string,
    points: MixtapeGainPoint[],
    save = true
  ) => {
    const current = state.resolveTrackEnvelopeState(id, param)
    if (!current.track || !current.durationSec) return
    const next = normalizeMixEnvelopePoints(param, points, current.durationSec)
    const stored = current.projection?.toSource(next) ?? next
    if (!same(current.points, next)) {
      // Preserve track identity and grid caches; only the edited envelope is reactive during a gesture.
      current.track[MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[param]] = stored
    }
    if (save) persist.scheduleMixEnvelopePersist(param, id, stored)
  }
  const resolveSegments = (id: string, param: MixtapeEnvelopeParamId) =>
    param === 'volume'
      ? state.resolveTrackVolumeMuteState(id)
      : state.resolveTrackStemSegmentState(id, param)
  const updateSegments = (
    id: string,
    param: MixtapeEnvelopeParamId,
    segments: MixtapeMuteSegment[],
    save: boolean
  ) => {
    const current = resolveSegments(id, param)
    if (!current.track || !current.durationSec) return
    if (param !== 'volume') {
      updatePoints(
        param,
        id,
        buildStemEnvelopeBySegments(param, current.durationSec, segments),
        save
      )
      return
    }
    const next = normalizeVolumeMuteSegments(segments, current.durationSec)
    const projection = state.resolveTrackVolumeMuteState(id).projection
    const stored = projection?.toSource(next) ?? next
    if (!same(current.segments, next)) current.track.volumeMuteSegments = stored
    if (save) persist.scheduleVolumeMuteSegmentsPersist(id, stored)
  }
  const flush = () => {
    void persist.flushPendingMixEnvelopePersist()
    void persist.flushPendingVolumeMutePersist()
  }
  const inverse = (entry: MixParamUndoEntry): MixParamUndoEntry | null => {
    if (entry.type === 'sample') return { ...entry, clip: params.readSample?.(entry.id) ?? null }
    if (entry.type === 'external')
      return entry.redo ? { ...entry, undo: entry.redo, redo: entry.undo } : null
    if (entry.type === 'stemHandoff') {
      const tracks = entry.tracks.map(({ trackId, echoOuts, filterOuts, effectsOnly }) => {
        const current = state.resolveTrackEnvelopeState(trackId, entry.stem)
        return current.track
          ? {
              trackId,
              points: cloneEnvelope(current.points),
              ...(effectsOnly ? { effectsOnly } : {}),
              ...(filterOuts ? { filterOuts: readFilterOuts(current.track.filterOuts) } : {}),
              ...(echoOuts ? { echoOuts: readEchoOuts(current.track.echoOuts) } : {})
            }
          : null
      })
      if (tracks.some((track) => !track)) return null
      return { ...entry, tracks: tracks.filter((track) => track !== null) }
    }
    if (entry.type === 'envelope') {
      const current = state.resolveTrackEnvelopeState(entry.trackId, entry.param)
      return current.track ? { ...entry, points: cloneEnvelope(current.points) } : null
    }
    const current = resolveSegments(entry.trackId, entry.param)
    return current.track
      ? { ...entry, segments: current.segments.map((segment) => ({ ...segment })) }
      : null
  }
  const savingStemEdit = ref(false)
  const saveLinkedEnvelopes = async (
    stem: TimelineHandoff['stem'] | 'volume',
    edits: StemEnvelopeSnapshot[],
    sourceTime = false
  ) => {
    if (savingStemEdit.value) return false
    savingStemEdit.value = true
    const current = edits.map(({ trackId }) => state.resolveTrackEnvelopeState(trackId, stem).track)
    try {
      await persist.flushPendingMixEnvelopePersist()
      await window.electron.ipcRenderer.invoke('mixtape:update-mix-envelope', {
        param: stem,
        requireAll: true,
        entries: edits.map(({ trackId, points, echoOuts, filterOuts, effectsOnly }, index) => ({
          effectsOnly,
          ...(filterOuts
            ? {
                filterOuts: readFilterOuts(filterOuts),
                beforeFilterOuts: readFilterOuts(current[index]?.filterOuts)
              }
            : {}),
          ...(echoOuts
            ? {
                echoOuts: readEchoOuts(echoOuts),
                beforeEchoOuts: readEchoOuts(current[index]?.echoOuts)
              }
            : {}),
          itemId: trackId,
          gainEnvelope: cloneEnvelope(
            (!sourceTime &&
              state.resolveTrackEnvelopeState(trackId, stem).projection?.toSource(points)) ||
              points
          )
        }))
      })
      if (current.some((track) => !track || !params.tracks.value.includes(track))) return false
      for (const { trackId, points, echoOuts, filterOuts, effectsOnly } of edits) {
        const track = current.find((item) => item?.id === trackId)
        if (track && echoOuts) track.echoOuts = echoOuts
        if (track && filterOuts) track.filterOuts = filterOuts
        if (!effectsOnly && track) {
          if (sourceTime) track[MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[stem]] = cloneEnvelope(points)
          else updatePoints(stem, trackId, points, false)
        }
      }
      if (edits.some((edit) => edit.echoOuts !== undefined || edit.filterOuts !== undefined))
        params.onTrackEffectsChanged?.()
      return true
    } catch (error) {
      console.error('[mixtape] Linked envelope save failed', error)
      params.onStemHandoffSaveError?.(stem)
      return false
    } finally {
      savingStemEdit.value = false
    }
  }
  const setStemRanges = async (playlistId: string, trackId: string, changes: StemRangeChange[]) => {
    if (!changes.length) return
    const save = async (reverse: boolean) => {
      if (savingStemEdit.value || !params.tracks.value.some((track) => track.id === trackId))
        return false
      const updates = reverse
        ? changes.map(({ field, before, after }) => ({ field, before: after, after: before }))
        : changes
      savingStemEdit.value = true
      try {
        await window.electron.ipcRenderer.invoke('mixtape:set-vocal-only-ranges', {
          playlistId,
          trackId,
          changes: updates
        })
        const current = params.tracks.value.find((track) => track.id === trackId)
        if (!current) return false
        for (const { field, after } of updates) current[field] = after
        params.onTrackEffectsChanged?.()
        return true
      } catch (error) {
        console.error('[mixtape] Could not save stem range edits', error)
        params.onVocalOnlySaveError?.()
        return false
      } finally {
        savingStemEdit.value = false
      }
    }
    if (await save(false))
      history.push({ type: 'external', undo: () => save(true), redo: () => save(false) })
  }
  const restore = (entry: MixParamUndoEntry) => {
    if (entry.type === 'sample')
      return params.restoreSample?.(entry.id, entry.project, entry.clip) ?? false
    if (entry.type === 'external') return entry.undo()
    interaction.selectedEnvelopePoint.value = null
    interaction.envelopeContextMenu.value = null
    const current = inverse(entry)
    if (!current || same(current, entry)) return false
    if (entry.type === 'stemHandoff') {
      return saveLinkedEnvelopes(entry.stem, entry.tracks)
    } else if (entry.type === 'envelope') updatePoints(entry.param, entry.trackId, entry.points)
    else updateSegments(entry.trackId, entry.param, entry.segments, true)
    flush()
    return true
  }
  const history = createGainEnvelopeHistory({
    inverse,
    restore,
    cancel: () => cancelEnvelopeGesture()
  })
  const curvePreview = shallowRef<{ param: CurveHandoff['stem']; edits: StemEnvelopeSnapshot[] }>()
  const copiedCurve = shallowRef<{
    param: MixtapeEnvelopeParamId
    points: { ratio: number; gain: number; bend?: number }[]
  } | null>(null)
  const hasCopiedCurve = computed(() => !!copiedCurve.value)
  function copyTrackEnvelopeCurve(trackId?: string) {
    const targetId = trackId || interaction.selectedEnvelopeValue.value?.trackId
    const param = params.resolveActiveParam()
    if (!targetId || !param || params.isSegmentSelectionMode()) return false
    const current = state.resolveTrackEnvelopeState(targetId, param)
    if (!current.track || !(current.durationSec > 0) || !current.points.length) return false
    copiedCurve.value = {
      param,
      points: current.points.map((point) => ({
        ratio: Math.max(0, Math.min(1, point.sec / current.durationSec)),
        gain: point.gain,
        ...(point.bend !== undefined ? { bend: point.bend } : {})
      }))
    }
    return true
  }
  function pasteTrackEnvelopeCurve(trackId?: string) {
    const clip = copiedCurve.value
    const targetId = trackId || interaction.selectedEnvelopeValue.value?.trackId
    const param = params.resolveActiveParam()
    if (!clip || !targetId || !param || params.isSegmentSelectionMode() || !params.isEditable())
      return false
    const current = state.resolveTrackEnvelopeState(targetId, param)
    if (!current.track || !(current.durationSec > 0)) return false
    const before = cloneEnvelope(current.points)
    const raw = clip.points.map((point) => ({
      sec: Number((point.ratio * current.durationSec).toFixed(4)),
      gain: point.gain,
      ...(point.bend !== undefined ? { bend: point.bend } : {})
    }))
    const next = normalizeMixEnvelopePoints(param, raw, current.durationSec)
    if (same(before, next)) return false
    history.push({ type: 'envelope', param, trackId: targetId, points: before })
    updatePoints(param, targetId, next)
    flush()
    return true
  }
  function flipTrackEnvelopeCurve(trackId?: string) {
    const targetId = trackId || interaction.selectedEnvelopeValue.value?.trackId
    const param = params.resolveActiveParam()
    if (!targetId || !param || params.isSegmentSelectionMode() || !params.isEditable()) return false
    const current = state.resolveTrackEnvelopeState(targetId, param)
    if (!current.track || !(current.durationSec > 0) || current.points.length < 2) return false
    const before = cloneEnvelope(current.points)
    const flipped = current.points
      .map((point) => ({
        sec: Number(Math.max(0, current.durationSec - point.sec).toFixed(4)),
        gain: point.gain,
        ...(point.bend !== undefined ? { bend: -point.bend } : {})
      }))
      .reverse()
    const next = normalizeMixEnvelopePoints(param, flipped, current.durationSec)
    if (same(before, next)) return false
    history.push({ type: 'envelope', param, trackId: targetId, points: before })
    updatePoints(param, targetId, next)
    flush()
    return true
  }
  function resetTrackEnvelopeCurve(trackId?: string) {
    const targetId = trackId || interaction.selectedEnvelopeValue.value?.trackId
    const param = params.resolveActiveParam()
    if (!targetId || !param || params.isSegmentSelectionMode() || !params.isEditable()) return false
    const current = state.resolveTrackEnvelopeState(targetId, param)
    if (!current.track || !(current.durationSec > 0)) return false
    const before = cloneEnvelope(current.points)
    const next = normalizeMixEnvelopePoints(param, [], current.durationSec)
    if (same(before, next)) return false
    history.push({ type: 'envelope', param, trackId: targetId, points: before })
    updatePoints(param, targetId, next)
    flush()
    return true
  }
  function applyEnvelopeRangeShape(shape: EnvelopeRangeShape) {
    const range = interaction.envelopeRange.value
    if (!range || params.isSegmentSelectionMode() || !params.isEditable()) return false
    const current = state.resolveTrackEnvelopeState(range.trackId, range.param)
    if (!current.track || !(current.durationSec > 0)) return false
    const before = cloneEnvelope(current.points)
    const next = buildEnvelopeRangeShape(
      range.param,
      current.points,
      range.start,
      range.end,
      shape,
      current.durationSec
    )
    if (same(before, next)) return false
    history.push({ type: 'envelope', param: range.param, trackId: range.trackId, points: before })
    updatePoints(range.param, range.trackId, next)
    flush()
    return true
  }
  function linkedFadeEdits(pair: CurveHandoff, time: number, edge?: HandoffEdge) {
    const anchor = edge ? pair.outgoing[edge] : pair.outgoing.time
    return [pair.outgoing, pair.incoming].map((fade) => ({
      trackId: fade.item.track.id,
      points: moveLinkedFade(fade, time - anchor, edge)
    }))
  }
  const interaction = createGainEnvelopeInteraction({
    params: { ...params, isEditable: () => params.isEditable() && !savingStemEdit.value },
    resolve: state.resolveTrackEnvelopeState,
    displayPoints: (id, param) =>
      curvePreview.value?.param === param
        ? curvePreview.value.edits.find((edit) => edit.trackId === id)?.points
        : undefined,
    grid: state.resolveDynamicVisibleGridLines,
    update: updatePoints,
    commit: (param, trackId, before) => {
      const current = state.resolveTrackEnvelopeState(trackId, param)
      if (!current.track || same(before, current.points)) return
      history.push({ type: 'envelope', param, trackId, points: cloneEnvelope(before) })
      updatePoints(param, trackId, current.points)
      flush()
    }
  })
  const mute = createGainEnvelopeMuteInteraction({
    activeParam: () =>
      params.isEditable() && !savingStemEdit.value && params.isSegmentSelectionMode()
        ? params.resolveActiveParam()
        : null,
    resolve: resolveSegments,
    grid: state.resolveVolumeMuteGrid,
    update: updateSegments,
    activeChanged: params.onGestureActiveChange,
    commit: (trackId, param, before) => {
      const current = resolveSegments(trackId, param)
      if (!current.track || same(before, current.segments)) return
      history.push({
        type: 'segment',
        trackId,
        param,
        segments: before.map((segment) => ({ ...segment }))
      })
      updateSegments(trackId, param, current.segments, true)
      flush()
    }
  })
  function cancelEnvelopeGesture() {
    const continuous = interaction.cancelEnvelopeGesture()
    return mute.cancel() || continuous
  }
  const stopModeWatch = watch(
    () => [params.resolveActiveParam(), params.isSegmentSelectionMode(), params.isEditable()],
    () => mute.cancel(),
    { flush: 'sync' }
  )
  function trackBeatTimes(item: TimelineTrackLayout, duration: number, downbeatsOnly = false) {
    const snapshot = buildTrackRuntimeTempoSnapshot({
      track: item.track,
      durationSec: duration,
      sourceDurationSec: params.resolveTrackSourceDurationSeconds(item.track),
      zoom: GRID_BEAT_LINE_ZOOM
    })
    return snapshot.visibleGridLines
      .filter((line) => !downbeatsOnly || line.level === 'downbeat')
      .map((line) => item.startSec + line.sec)
  }
  function planTransitionFadeReset(
    param: TransitionFadeParam,
    overlap: TransitionRange,
    items: TimelineTrackLayout[]
  ): ComparisonEdit[] {
    const edits: ComparisonEdit[] = []
    for (const item of items) {
      const { track, durationSec, points } = state.resolveTrackEnvelopeState(item.track.id, param)
      if (!track || durationSec <= 0) return []
      const after = resetTransitionEnvelope(param, overlap, item.startSec, durationSec, points)
      if (!same(points, after)) {
        const view = state.resolveTrackEnvelopeState(track.id, param).projection
        edits.push({
          track,
          duration: view?.base ?? durationSec,
          before: view?.source ?? points,
          after: view?.toSource(after) ?? after
        })
      }
    }
    return edits
  }
  async function editComparisonCurves(
    lane: TransitionFadeParam,
    edits: ComparisonEdit[],
    transitionPresetKey?: string
  ) {
    const field = MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[lane]
    const changed = edits
      .map((edit) => {
        const stored = edit.track[field]
        return {
          ...edit,
          storedBefore: cloneEnvelope(stored?.length ? stored : edit.before),
          after: normalizeMixEnvelopePoints(lane, edit.after, edit.duration)
        }
      })
      .filter((edit) => !same(edit.before, edit.after))
    if (!changed.length) return
    async function apply(undo: boolean) {
      if (
        changed.some(({ track, duration, before, after }) => {
          const current = params.tracks.value.find((item) => item.id === track.id)
          return (
            !current ||
            !same(
              normalizeMixEnvelopePoints(lane, current[field], duration),
              normalizeMixEnvelopePoints(lane, undo ? after : before, duration)
            )
          )
        })
      )
        return false
      return saveLinkedEnvelopes(
        lane,
        changed.map((edit) => ({
          trackId: edit.track.id,
          points: undo ? edit.storedBefore : edit.after
        })),
        true
      )
    }
    if (await apply(false))
      history.push({
        type: 'external',
        undo: () => apply(true),
        redo: () => apply(false),
        transitionPresetKey
      })
  }
  return {
    ...interaction,
    trackBeatTimes,
    previewCurveHandoff: (pair: CurveHandoff, time: number | null, edge?: HandoffEdge) => {
      curvePreview.value =
        time === null ? undefined : { param: pair.stem, edits: linkedFadeEdits(pair, time, edge) }
    },
    stemHandoffBeats: (pair: TimelineHandoff, edge?: HandoffEdge) => {
      const beats = trackBeatTimes(pair.outgoing.item, pair.outgoing.duration)
      if (!isCurveHandoff(pair) || !beats.length) return beats
      // Keep an off-grid fade's offset when moving it by whole beats.
      const reference = pair.outgoing[edge ?? 'start']
      const anchor = edge ? reference : pair.outgoing.time
      const nearest = beats.reduce((a, b) =>
        Math.abs(b - reference) < Math.abs(a - reference) ? b : a
      )
      return beats.map((beat) => anchor + (beat - nearest))
    },
    savingStemEdit,
    setStemRanges,
    planTransitionFadeReset,
    editComparisonCurves,
    applyLaneStyle: async (
      lane: HandoffLane,
      style: HandoffStyle,
      pair: TransitionPair,
      layout: TimelineTrackLayout[],
      transitionPresetKey?: string
    ) => {
      const edits: ComparisonEdit[] = []
      for (const id of [pair.outgoing, pair.incoming]) {
        const item = layout.find((i) => i.track.id === id)
        const current = state.resolveTrackEnvelopeState(id, lane)
        if (!item || !current.track || !current.durationSec) return
        const after = presetEnvelope(
          style === 'crossfade' || style === 'twoBars' ? 'crossfade' : 'cut',
          pair,
          id === pair.outgoing,
          item.startSec,
          current.durationSec,
          current.points,
          lane,
          style
        )
        const view = current.projection
        edits.push({
          track: current.track,
          duration: view?.base ?? current.durationSec,
          before: view?.source ?? current.points,
          after: view?.toSource(after) ?? after
        })
      }
      await editComparisonCurves(lane, edits, transitionPresetKey)
    },
    applyTransitionPreset: async (
      preset: 'filter' | ExitEffect | 'crossfade' | 'cut' | 'low' | 'mid' | 'high',
      pair: TransitionPair,
      layout: TimelineTrackLayout[],
      transitionPresetKey?: string
    ) => {
      const exit = isExitEffect(preset)
      const effectsOnly = preset === 'filter' || exit
      const param = preset === 'crossfade' || preset === 'cut' || effectsOnly ? 'volume' : preset
      if (savingStemEdit.value || !params.isEditable() || params.resolveActiveParam() !== param)
        return
      const before: StemEnvelopeSnapshot[] = []
      const after: StemEnvelopeSnapshot[] = []
      for (const id of [pair.outgoing, pair.incoming]) {
        const item = layout.find((item) => item.track.id === id)
        const current = state.resolveTrackEnvelopeState(id, param)
        if (!item || !current.track || !current.durationSec) return
        if (effectsOnly && id !== pair.outgoing) continue
        const filters = readFilterOuts(current.track.filterOuts)
        const bar = pair.filterBar
        const activeFilter =
          bar && filters.find((r) => Math.abs(r.startSec + item.startSec - bar.start) < 0.001)
        const nextFilters = filters.filter((r) =>
          activeFilter && preset === 'filter'
            ? r !== activeFilter
            : r.endSec <= pair.start - item.startSec || r.startSec >= pair.end - item.startSec
        )
        const editFilter =
          id === pair.outgoing && (preset === 'filter' || filters.length !== nextFilters.length)
        if (preset === 'filter' && !activeFilter) {
          if (!bar) return
          nextFilters.push({
            startSec: Math.max(0, bar.start - item.startSec),
            cutSec: Math.min(current.durationSec, bar.end - item.startSec),
            endSec: current.durationSec
          })
        }
        const ranges = readEchoOuts(current.track.echoOuts)
        const echoPivot = pair.echoPivot ?? pair.pivot
        const activeEcho = ranges.find(
          (r) => Math.abs(r.startSec + item.startSec - echoPivot) < 0.001
        )
        const keep =
          exit && activeEcho
            ? ranges.filter((r) => r !== activeEcho)
            : ranges.filter(
                (r) =>
                  r.endSec <= pair.start - item.startSec || r.startSec >= pair.end - item.startSec
              )
        const editEcho = id === pair.outgoing && (exit || keep.length !== ranges.length)
        if (exit && (!activeEcho || (activeEcho.kind ?? 'echo') !== preset)) {
          const beatSec = pair.echoBeatSec
          if (!beatSec || beatSec <= 0 || beatSec > echoPivot - item.startSec + 0.0001) return
          keep.push({
            startSec: echoPivot - item.startSec,
            endSec: current.durationSec,
            beatSec,
            ...(preset === 'echo' ? {} : { kind: preset })
          })
        }
        before.push({
          trackId: id,
          points: cloneEnvelope(current.points),
          ...(effectsOnly ? { effectsOnly } : {}),
          ...(editFilter ? { filterOuts: filters } : {}),
          ...(editEcho ? { echoOuts: ranges } : {})
        })
        after.push({
          trackId: id,
          ...(effectsOnly ? { effectsOnly } : {}),
          ...(editFilter ? { filterOuts: readFilterOuts(nextFilters) } : {}),
          ...(editEcho ? { echoOuts: readEchoOuts(keep) } : {}),
          points: effectsOnly
            ? cloneEnvelope(current.points)
            : presetEnvelope(
                preset,
                pair,
                id === pair.outgoing,
                item.startSec,
                current.durationSec,
                current.points
              )
        })
      }
      if (!same(before, after) && (await saveLinkedEnvelopes(param, after)))
        history.push({ type: 'stemHandoff', stem: param, tracks: before, transitionPresetKey })
    },
    createStemHandoff: async (
      stem: MixtapeWaveformStemId,
      target: StemSwapTarget,
      replacePreset = false
    ) => {
      if (savingStemEdit.value || !params.isEditable() || params.resolveActiveParam() !== stem)
        return
      const before: StemEnvelopeSnapshot[] = []
      const after: StemEnvelopeSnapshot[] = []
      for (const item of [target.outgoing, target.incoming]) {
        const current = state.resolveTrackEnvelopeState(item.track.id, stem)
        if (!current.track || !current.durationSec) return
        const ranges = readEchoOuts(current.track.echoOuts)
        const keep = ranges.filter(
          (r) =>
            r.endSec <= target.start - item.startSec || r.startSec >= target.end - item.startSec
        )
        const filters = readFilterOuts(current.track.filterOuts)
        const keptFilters = filters.filter(
          (r) =>
            r.endSec <= target.start - item.startSec || r.startSec >= target.end - item.startSec
        )
        const clearFilter =
          replacePreset && item === target.outgoing && keptFilters.length !== filters.length
        const clearEcho = replacePreset && item === target.outgoing && keep.length !== ranges.length
        before.push({
          trackId: item.track.id,
          points: cloneEnvelope(current.points),
          ...(clearFilter ? { filterOuts: filters } : {}),
          ...(clearEcho ? { echoOuts: ranges } : {})
        })
        after.push({
          trackId: item.track.id,
          ...(clearFilter ? { filterOuts: keptFilters } : {}),
          ...(clearEcho ? { echoOuts: keep } : {}),
          points: applyStemSwapToEnvelope(
            stem,
            current.points,
            current.durationSec,
            target,
            item === target.outgoing
          )
        })
      }
      if (!same(before, after) && (await saveLinkedEnvelopes(stem, after)))
        history.push({ type: 'stemHandoff', stem, tracks: before })
    },
    commitStemHandoff: async (pair: TimelineHandoff, time: number, edge?: HandoffEdge) => {
      const { stem } = pair
      if (edge && !isCurveHandoff(pair)) return
      const bounds =
        edge && isCurveHandoff(pair)
          ? handoffEdgeBounds(pair, edge)
          : { anchor: pair.outgoing.time, min: pair.min, max: pair.max }
      if (
        savingStemEdit.value ||
        !params.isEditable() ||
        params.resolveActiveParam() !== stem ||
        !Number.isFinite(time) ||
        time < bounds.min ||
        time > bounds.max ||
        Math.abs(time - bounds.anchor) < 0.0001
      )
        return
      const cuts = [pair.outgoing, pair.incoming]
      if (
        cuts.some(
          (cut) =>
            !params.tracks.value.includes(cut.item.track) ||
            cut.item.track[MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[stem]] !== cut.points
        )
      )
        return
      const before = cuts.map((cut) => ({
        trackId: cut.item.track.id,
        points: cloneEnvelope(cut.points)
      }))
      const after = isCurveHandoff(pair)
        ? linkedFadeEdits(pair, time, edge)
        : [pair.outgoing, pair.incoming].map((cut) => ({
            trackId: cut.item.track.id,
            points: moveStemCut(cut, time)
          }))
      if (await saveLinkedEnvelopes(stem, after))
        history.push({ type: 'stemHandoff', stem, tracks: before })
    },
    cancelEnvelopeGesture,
    canUndoMixParam: history.canUndoMixParam,
    canRedoMixParam: history.canRedoMixParam,
    lastUndoPresetKey: history.lastUndoPresetKey,
    undoLastTransitionPreset: (key: string) =>
      !savingStemEdit.value && history.undoLastTransitionPreset(key),
    undoLastMixParamChange: () => !savingStemEdit.value && history.undoLastMixParamChange(),
    redoLastMixParamChange: () => !savingStemEdit.value && history.redoLastMixParamChange(),
    recordSampleChange: (entry: Extract<MixParamUndoEntry, { type: 'sample' }>) =>
      history.push(entry),
    pushExternalUndoStep: (
      undo: (() => boolean | Promise<boolean>) | null | undefined,
      redo?: () => boolean | Promise<boolean>,
      transitionPresetKey?: string
    ) => {
      if (typeof undo === 'function')
        history.push({ type: 'external', undo, redo, transitionPresetKey })
    },
    handleEnvelopeStageMouseDown: (item: TimelineTrackLayout, event: PointerEvent) => {
      if (params.isSegmentSelectionMode()) mute.begin(item, event)
      else interaction.handleEnvelopeStageMouseDown(item, event)
    },
    resolveVolumeSegmentMasks: (item: TimelineTrackLayout) => {
      const current = state.resolveTrackVolumeMuteState(item.track.id)
      return resolveVolumeMuteSegmentMasks(current.durationSec, current.segments)
    },
    toggleVolumeMuteRange: (trackId: string, startSec: number, endSec: number) => {
      const current = resolveSegments(trackId, 'volume')
      if (!current.track || endSec <= startSec) return false
      const before = current.segments
      const next = toggleVolumeMuteIntervals(before, new Map([['selected', { startSec, endSec }]]))
      if (same(before, next)) return false
      history.push({
        type: 'segment',
        trackId,
        param: 'volume',
        segments: before.map((segment) => ({ ...segment }))
      })
      updateSegments(trackId, 'volume', next, true)
      flush()
      return true
    },
    flushPendingVolumeMutePersist: persist.flushPendingVolumeMutePersist,
    flushPendingMixEnvelopePersist: persist.flushPendingMixEnvelopePersist,
    hasCopiedCurve,
    copyTrackEnvelopeCurve,
    pasteTrackEnvelopeCurve,
    flipTrackEnvelopeCurve,
    resetTrackEnvelopeCurve,
    applyEnvelopeRangeShape,
    cleanupGainEnvelopeEditor: () => {
      interaction.cleanup()
      mute.cancel()
      stopModeWatch()
      history.clear()
      flush()
    }
  }
}

export type MixtapeGainEnvelopeEditor = ReturnType<typeof createMixtapeGainEnvelopeEditor>
