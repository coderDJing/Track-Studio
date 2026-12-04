import { TIMELINE_VISUAL_SCALE_MIN } from './timelineVisualScaleConfig'
import { computed, type Ref } from 'vue'
import {
  DEFAULT_LANE_COUNT,
  resolveMixtapeEnvelopePreviewLaneBaseHeight,
  resolveMixtapeOverviewLaneBaseHeight
} from '@renderer/composables/mixtape/constants'
import {
  MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM,
  MIXTAPE_STEM_SEGMENT_PARAMS,
  STEM_PARAM_LABEL_KEY,
  buildMixEnvelopePolylineByControlPoints,
  normalizeMixEnvelopePoints
} from '@renderer/composables/mixtape/gainEnvelope'
import { muteRangeFields, mergeTrackRanges, excludeTrackRange } from '@shared/mixtapeVocalOnly'
import { readStemMuteIntervals } from './gainEnvelopeStemSegments'
import { resolveVolumeMuteSegmentMasks } from '@renderer/composables/mixtape/gainEnvelopeEditorGrid'
import type { MixSegmentMask } from '@renderer/composables/mixtape/gainEnvelopeEditorTypes'
import type {
  MixtapeEnvelopeParamId,
  MixtapeTrack,
  MixtapeWaveformStemId,
  TimelineTrackLayout
} from '@renderer/composables/mixtape/types'

type MaybeRef<T> = Readonly<Ref<T>> | T

type UseMixtapeEnvelopePreviewOptions = {
  laneIndices: MaybeRef<number[]>
  laneHeight: MaybeRef<number>
  previewParams?: MaybeRef<MixtapeEnvelopeParamId[]>
  showStemPreviewRows: MaybeRef<boolean>
  timelineVisualScale: MaybeRef<number>
  timelineContentWidth: MaybeRef<number>
  timelineScrollLeft: MaybeRef<number>
  tracks: Readonly<Ref<MixtapeTrack[]>>
  resolveTrackDurationSeconds: (track: MixtapeTrack) => number
}

export type TrackEnvelopePreviewLine = {
  key: MixtapeEnvelopeParamId
  points: string
  color: string
  neutral: boolean
}

export type TrackStemPreviewRow = {
  key: MixtapeWaveformStemId
  muteSegments: MixSegmentMask[]
}

type TrackEnvelopePreviewLegendItem = {
  key: string
  labelKey: string
  kind: 'curve' | 'stem' | 'loop-source' | 'loop-repeat'
}

type TrackPreviewCacheEntry = {
  lines: TrackEnvelopePreviewLine[]
  stemRows: TrackStemPreviewRow[]
}

const DEFAULT_TRACK_ENVELOPE_PREVIEW_PARAMS: MixtapeEnvelopeParamId[] = ['gain', 'volume']
const PREVIEW_PARAM_LABEL_KEYS = {
  ...STEM_PARAM_LABEL_KEY,
  gain: 'mixtape.mixParamGain',
  high: 'mixtape.mixParamHigh',
  mid: 'mixtape.mixParamMid',
  low: 'mixtape.mixParamLow',
  volume: 'mixtape.mixParamVolume'
}

const TRACK_ENVELOPE_PREVIEW_EDGE_INSET_PERCENT = 1.2

const TIMELINE_TRACK_LANE_GAP_PX = 8
const TIMELINE_TRACK_VERTICAL_PADDING_PX = 10
const TIMELINE_TRACK_LANE_BORDER_PX = 2

const normalizeEnvelopePreviewPolyline = (points: string) =>
  points.replace(
    /(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g,
    (_matched, xText: string, yText: string) => {
      const y = Number(yText)
      if (!Number.isFinite(y)) return `${xText},${yText}`
      const safeY = Math.max(
        TRACK_ENVELOPE_PREVIEW_EDGE_INSET_PERCENT,
        Math.min(100 - TRACK_ENVELOPE_PREVIEW_EDGE_INSET_PERCENT, y)
      )
      return `${xText},${safeY.toFixed(3)}`
    }
  )

const unwrapMaybeRef = <T>(value: MaybeRef<T>): T => {
  if (value && typeof value === 'object' && 'value' in value) {
    return (value as Readonly<Ref<T>>).value
  }
  return value as T
}

export const useMixtapeEnvelopePreview = (options: UseMixtapeEnvelopePreviewOptions) => {
  const EMPTY_TRACK_LINES: TrackEnvelopePreviewLine[] = []
  const EMPTY_STEM_ROWS: TrackStemPreviewRow[] = []
  const previewParams = computed<MixtapeEnvelopeParamId[]>(() => {
    const params = options.previewParams
      ? unwrapMaybeRef(options.previewParams)
      : DEFAULT_TRACK_ENVELOPE_PREVIEW_PARAMS
    if (!Array.isArray(params) || params.length === 0) {
      return DEFAULT_TRACK_ENVELOPE_PREVIEW_PARAMS
    }
    return params
  })
  const showStemPreviewRows = computed(() => Boolean(unwrapMaybeRef(options.showStemPreviewRows)))
  const trackEnvelopePreviewLegend = computed<TrackEnvelopePreviewLegendItem[]>(() => {
    const items: TrackEnvelopePreviewLegendItem[] = previewParams.value.map((param) => ({
      key: param,
      labelKey: PREVIEW_PARAM_LABEL_KEYS[param],
      kind: 'curve'
    }))
    if (showStemPreviewRows.value) {
      items.push(
        ...MIXTAPE_STEM_SEGMENT_PARAMS.map((stem) => ({
          key: stem,
          labelKey: STEM_PARAM_LABEL_KEY[stem],
          kind: 'stem' as const
        }))
      )
    }
    if (options.tracks.value.some((track) => track.loopSegments?.length || track.loopSegment)) {
      items.push(
        { key: 'loop-source', labelKey: 'mixtape.loopSourceTag', kind: 'loop-source' },
        { key: 'loop-repeat', labelKey: 'mixtape.loopRepeatTag', kind: 'loop-repeat' }
      )
    }
    return items
  })

  const timelineTrackAreaHeight = computed(() => {
    const laneIndices = unwrapMaybeRef(options.laneIndices)
    const laneHeight = unwrapMaybeRef(options.laneHeight)
    const laneCount = Math.max(0, Array.isArray(laneIndices) ? laneIndices.length : 0)
    const safeLaneHeight = Math.max(0, Number(laneHeight) || 0)
    if (!laneCount || !safeLaneHeight) return 0
    const laneOuterHeight = safeLaneHeight + TIMELINE_TRACK_LANE_BORDER_PX
    const gaps = Math.max(0, laneCount - 1) * TIMELINE_TRACK_LANE_GAP_PX
    const verticalPadding = TIMELINE_TRACK_VERTICAL_PADDING_PX * 2
    return Math.round(laneOuterHeight * laneCount + gaps + verticalPadding)
  })

  const timelineAdaptiveStyle = computed(() => {
    const scale = Math.max(
      TIMELINE_VISUAL_SCALE_MIN,
      Number(unwrapMaybeRef(options.timelineVisualScale)) || 1
    )
    const laneIndices = unwrapMaybeRef(options.laneIndices)
    const laneCount = Array.isArray(laneIndices) ? laneIndices.length : DEFAULT_LANE_COUNT
    return {
      '--timeline-envelope-preview-lane-height': `${Math.max(
        1,
        Math.round(resolveMixtapeEnvelopePreviewLaneBaseHeight(laneCount) * scale)
      )}px`,
      '--timeline-overview-lane-height': `${Math.max(
        1,
        Math.round(resolveMixtapeOverviewLaneBaseHeight(laneCount) * scale)
      )}px`
    }
  })

  const trackPreviewCache = computed(() => {
    const cache = new Map<string, TrackPreviewCacheEntry>()
    const showStemRows = showStemPreviewRows.value
    for (const track of options.tracks.value) {
      const trackId = String(track?.id || '').trim()
      if (!trackId) continue
      const durationSec = Math.max(0, Number(options.resolveTrackDurationSeconds(track)) || 0)
      if (!durationSec) {
        cache.set(trackId, { lines: EMPTY_TRACK_LINES, stemRows: EMPTY_STEM_ROWS })
        continue
      }
      const lines = previewParams.value
        .map((param) => {
          const envelopeField = MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[param]
          const normalizedPoints = normalizeMixEnvelopePoints(
            param,
            (track as Record<string, unknown>)[envelopeField],
            durationSec
          )
          if (normalizedPoints.length < 2) return null
          const points = buildMixEnvelopePolylineByControlPoints({
            param,
            points: normalizedPoints,
            durationSec
          })
          if (!points) return null
          return {
            key: param,
            points: normalizeEnvelopePreviewPolyline(points),
            color: `var(--mixtape-preview-${param})`,
            neutral: normalizedPoints.every((point) => point.gain === 1)
          }
        })
        .filter((line): line is TrackEnvelopePreviewLine => line !== null)
      const stemRows = showStemRows
        ? MIXTAPE_STEM_SEGMENT_PARAMS.map((stemId) => {
            const field = MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[stemId]
            const points = normalizeMixEnvelopePoints(stemId, track[field], durationSec)
            const muted = readStemMuteIntervals(points)
            const ranges = (track.instrumentalRanges ?? []).reduce(
              excludeTrackRange,
              track.vocalOnlyRanges ?? []
            )
            const effective =
              stemId === 'vocal'
                ? mergeTrackRanges([
                    ...ranges.reduce(excludeTrackRange, muted),
                    ...(track.instrumentalRanges ?? []),
                    ...(track.vocalMuteRanges ?? [])
                  ])
                : mergeTrackRanges([...muted, ...ranges, ...(track[muteRangeFields[stemId]] ?? [])])
            return {
              key: stemId,
              muteSegments: resolveVolumeMuteSegmentMasks(durationSec, effective)
            }
          })
        : EMPTY_STEM_ROWS
      cache.set(trackId, {
        lines: lines.length ? lines : EMPTY_TRACK_LINES,
        stemRows
      })
    }
    return cache
  })

  const resolveTrackEnvelopePreviewLines = (
    item: TimelineTrackLayout
  ): TrackEnvelopePreviewLine[] =>
    trackPreviewCache.value.get(item.track.id)?.lines || EMPTY_TRACK_LINES

  const resolveTrackStemPreviewRows = (item: TimelineTrackLayout): TrackStemPreviewRow[] =>
    trackPreviewCache.value.get(item.track.id)?.stemRows || EMPTY_STEM_ROWS

  const trackEnvelopePreviewViewportStyle = computed(() => {
    const safeWidth = Math.max(0, Number(unwrapMaybeRef(options.timelineContentWidth)) || 0)
    const safeScrollLeft = Math.max(0, Number(unwrapMaybeRef(options.timelineScrollLeft)) || 0)
    return {
      width: `${safeWidth}px`,
      transform: `translate3d(${-safeScrollLeft}px, 0, 0)`
    }
  })

  return {
    trackEnvelopePreviewLegend,
    timelineTrackAreaHeight,
    timelineAdaptiveStyle,
    resolveTrackEnvelopePreviewLines,
    resolveTrackStemPreviewRows,
    trackEnvelopePreviewViewportStyle
  }
}
