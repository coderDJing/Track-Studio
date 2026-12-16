import { formatTransitionTime } from '@shared/playerTime'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import { curveWindows } from './transitionCurveWindow'
import { sliceEnvelope } from './gainEnvelopeEditing'
import {
  MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM,
  buildMixEnvelopePolylineByControlPoints,
  normalizeMixEnvelopePoints
} from './gainEnvelope'
import {
  studioStemParams,
  studioToneParams,
  type StudioTransitionCategory
} from './studioTransitionControls'
import type { TransitionDirectoryRow } from './transitionDirectory'
import type { MixtapeEnvelopeParamId, MixtapeTrack } from './types'
import type { MixParamId } from './useMixtapeMixParamUi'

export type InspectorEnergyTrend = 'lift' | 'cool' | 'steady' | ''

export interface InspectorTransitionMeta {
  overlapSec: number
  overlapText: string
  bpmText: string
  bpmWarn: boolean
  keyText: string
  energyText: string
  energyTrend: InspectorEnergyTrend
  compatible: boolean | null
}

export interface InspectorCurveLine {
  key: string
  laneIndex: number
  path: string
}

export interface InspectorCurveOption {
  id: MixtapeEnvelopeParamId
  label: string
  lines: InspectorCurveLine[]
  hasEdit: boolean
  mutedOut: boolean
  mutedIn: boolean
}

const stemOptions = studioStemParams.map((id) => ({
  id,
  label: 'mixtape.studio.stemParam.' + id
}))

export function summarizeInspectorTransitionMeta(
  row: TransitionDirectoryRow
): InspectorTransitionMeta {
  const overlapSec = Math.max(0, row.end - row.start)
  const bpms = row.bpms.filter((value): value is number => !!value && Number.isFinite(value))
  let bpmText = ''
  let bpmWarn = false
  if (bpms.length === 2) {
    const [a, b] = bpms
    const fmt = (v: number) =>
      Math.abs(v - Math.round(v)) < 0.05 ? String(Math.round(v)) : v.toFixed(1)
    bpmText = Math.abs(a - b) < 0.05 ? `${fmt(a)} BPM` : `${fmt(a)} → ${fmt(b)} BPM`
    const minBpm = Math.min(a, b)
    bpmWarn = minBpm > 0 && Math.abs(b - a) / minBpm > 0.08
  }
  const keys = row.keys
  const keyText =
    keys.length === 2 && keys[0] && keys[1]
      ? keys[0] === keys[1]
        ? keys[0]
        : `${keys[0]} → ${keys[1]}`
      : ''
  let energyText = ''
  let energyTrend: InspectorEnergyTrend = ''
  if (row.items.length === 2) {
    const outEnergy = row.items[0].track.energyScore
    const inEnergy = row.items[1].track.energyScore
    if (
      typeof outEnergy === 'number' &&
      Number.isFinite(outEnergy) &&
      typeof inEnergy === 'number' &&
      Number.isFinite(inEnergy)
    ) {
      const outPct = Math.round(outEnergy * 100)
      const inPct = Math.round(inEnergy * 100)
      const diff = inPct - outPct
      energyTrend = diff >= 8 ? 'lift' : diff <= -8 ? 'cool' : 'steady'
      const arrow = energyTrend === 'lift' ? '↑' : energyTrend === 'cool' ? '↓' : '→'
      energyText = `${outPct}% → ${inPct}% ${arrow}`
    }
  }
  return {
    overlapSec,
    overlapText: overlapSec > 0 ? formatTransitionTime(overlapSec) : '',
    bpmText,
    bpmWarn,
    keyText,
    energyText,
    energyTrend,
    compatible: row.compatible
  }
}

export function detectInspectorCategoryEdits(
  row: TransitionDirectoryRow
): Record<StudioTransitionCategory, boolean> {
  const items = row.items
  const anyEdited = (params: readonly MixtapeEnvelopeParamId[]) =>
    items.some(({ track }) =>
      params.some((param) =>
        track[MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[param]]?.some(
          (pt) => Math.abs(pt.gain - 1) > 0.001
        )
      )
    )
  const hasFx =
    items.length === 2 &&
    !!(
      items[0].track.studioTransitionFx?.[items[1].track.id]?.length ||
      items[0].track.studioKeyChanges?.[items[1].track.id]
    )
  return {
    curves: anyEdited(studioToneParams.map((p) => p.id)),
    stems: anyEdited(studioStemParams),
    effects: hasFx
  }
}

export function buildInspectorCurveOptions(params: {
  row: TransitionDirectoryRow
  category: StudioTransitionCategory
  curveKeys: readonly MixParamId[]
  sourceDurationOf: (track: MixtapeTrack) => number
}): InspectorCurveOption[] {
  const { row, category, curveKeys, sourceDurationOf } = params
  if (category === 'effects') return []
  const options =
    category === 'stems'
      ? stemOptions
      : studioToneParams.filter((option) => curveKeys.includes(option.id))
  const sides = row.items.map(({ track, startSec, laneIndex }) => {
    const snapshot = buildTrackRuntimeTempoSnapshot({
      track,
      sourceDurationSec: sourceDurationOf(track)
    })
    const duration = snapshot.baseDurationSec
    return {
      track,
      laneIndex,
      duration,
      windows: curveWindows(track, startSec, duration, row, snapshot.timeMapInput.localCuts)
    }
  })

  function lines(param: MixtapeEnvelopeParamId): InspectorCurveLine[] {
    return sides.flatMap(({ track, duration, laneIndex, windows }) => {
      const points = normalizeMixEnvelopePoints(
        param,
        track[MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[param]],
        duration
      )
      return windows.map((window) => {
        const section = sliceEnvelope(param, points, window.start, window.end)
        const offset = window.begin - row.start - window.start
        return {
          key: track.id + ':' + window.begin,
          laneIndex,
          path: buildMixEnvelopePolylineByControlPoints({
            param,
            points: section.map((p) => ({ ...p, sec: p.sec + offset })),
            durationSec: row.end - row.start,
            normalize: false
          })
        }
      })
    })
  }

  function sideMuted(param: MixtapeEnvelopeParamId, sideIndex: 0 | 1): boolean {
    const entry = sides[sideIndex]
    if (!entry || !entry.windows.length) return false
    const points = normalizeMixEnvelopePoints(
      param,
      entry.track[MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[param]],
      entry.duration
    )
    return entry.windows.every((window) => {
      const section = sliceEnvelope(param, points, window.start, window.end)
      return section.length > 0 && section.every((p) => p.gain <= 0.02)
    })
  }

  function paramHasEdit(param: MixtapeEnvelopeParamId): boolean {
    return sides.some(({ track }) =>
      track[MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[param]]?.some((p) => Math.abs(p.gain - 1) > 0.001)
    )
  }

  return options.map((option) => ({
    ...option,
    lines: lines(option.id),
    hasEdit: paramHasEdit(option.id),
    mutedOut: category === 'stems' && sides.length === 2 ? sideMuted(option.id, 0) : false,
    mutedIn: category === 'stems' && sides.length === 2 ? sideMuted(option.id, 1) : false
  }))
}
