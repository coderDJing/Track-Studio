import { computed } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import type { AudioEditClip } from '@shared/audioEditTimeline'
import type { ResolvedSongStructureSection } from '@shared/songStructureTimeline'
import type { SongBeatGridMapV2 } from '@shared/songBeatGridMapV2'
import { useHorizontalBrowsePhraseTimeline } from './horizontalBrowsePhraseTimeline'
import { HORIZONTAL_BROWSE_DETAIL_PLAYHEAD_RATIO } from './horizontalBrowseWaveform.constants'

type ReadonlyValue<T> = Readonly<{ value: T }>

export type VisibleDetailPhraseSegment = {
  key: string
  kind: string
  name: string
  startSec: number
  endSec: number
  fillStartSec: number | null
  leftPct: number
  widthPct: number
  clippedLeft: boolean
  clippedRight: boolean
  active: boolean
  strength: number
  fillLeftPct: number | null
  fillWidthPct: number | null
  fillClippedLeft: boolean
}

export type VisibleDetailPhraseBoundary = {
  key: string
  kind: string
  markerType: 'section' | 'fill'
  leftPct: number
}

export type VisibleDetailPhraseProjection = {
  segments: VisibleDetailPhraseSegment[]
  boundaries: VisibleDetailPhraseBoundary[]
}

const BOUNDARY_EPSILON_SEC = 0.005

export const projectDetailPhrasesToViewport = (options: {
  sections: readonly ResolvedSongStructureSection[]
  viewportStartSec: number
  viewportDurationSec: number
  playheadRatio?: number
}): VisibleDetailPhraseProjection => {
  const { sections, viewportStartSec, viewportDurationSec } = options
  if (
    !sections.length ||
    !Number.isFinite(viewportStartSec) ||
    !Number.isFinite(viewportDurationSec) ||
    viewportDurationSec <= 0
  ) {
    return { segments: [], boundaries: [] }
  }

  const viewportEndSec = viewportStartSec + viewportDurationSec
  const playheadRatio =
    typeof options.playheadRatio === 'number' && Number.isFinite(options.playheadRatio)
      ? options.playheadRatio
      : HORIZONTAL_BROWSE_DETAIL_PLAYHEAD_RATIO
  const playheadSec = viewportStartSec + viewportDurationSec * playheadRatio

  const segments: VisibleDetailPhraseSegment[] = []
  const boundaries: VisibleDetailPhraseBoundary[] = []

  for (let index = 0; index < sections.length; index += 1) {
    const section = sections[index]
    if (section.endSec <= viewportStartSec || section.startSec >= viewportEndSec) continue

    const clampedStartSec = Math.max(section.startSec, viewportStartSec)
    const clampedEndSec = Math.min(section.endSec, viewportEndSec)
    const visibleSpanSec = clampedEndSec - clampedStartSec
    if (visibleSpanSec <= 0) continue

    const leftPct = ((clampedStartSec - viewportStartSec) / viewportDurationSec) * 100
    const widthPct = (visibleSpanSec / viewportDurationSec) * 100
    const clippedLeft = section.startSec < viewportStartSec
    const clippedRight = section.endSec > viewportEndSec
    const active = playheadSec >= section.startSec && playheadSec < section.endSec

    let fillLeftPct: number | null = null
    let fillWidthPct: number | null = null
    let fillClippedLeft = false

    if (
      section.fillStartSec !== null &&
      section.fillStartSec < clampedEndSec &&
      section.endSec > clampedStartSec
    ) {
      const visibleFillStartSec = Math.max(section.fillStartSec, clampedStartSec)
      const visibleFillSpanSec = clampedEndSec - visibleFillStartSec
      if (visibleFillSpanSec > 0) {
        fillLeftPct = ((visibleFillStartSec - clampedStartSec) / visibleSpanSec) * 100
        fillWidthPct = (visibleFillSpanSec / visibleSpanSec) * 100
        fillClippedLeft = section.fillStartSec < clampedStartSec
      }
      if (
        section.fillStartSec > viewportStartSec + BOUNDARY_EPSILON_SEC &&
        section.fillStartSec < viewportEndSec - BOUNDARY_EPSILON_SEC
      ) {
        boundaries.push({
          key: `${section.key}-fill`,
          kind: section.kind,
          markerType: 'fill',
          leftPct: ((section.fillStartSec - viewportStartSec) / viewportDurationSec) * 100
        })
      }
    }

    if (
      section.startSec > viewportStartSec + BOUNDARY_EPSILON_SEC &&
      section.startSec < viewportEndSec - BOUNDARY_EPSILON_SEC &&
      !(index === 0 && section.startSec <= BOUNDARY_EPSILON_SEC)
    ) {
      boundaries.push({
        key: `${section.key}-start`,
        kind: section.kind,
        markerType: 'section',
        leftPct: ((section.startSec - viewportStartSec) / viewportDurationSec) * 100
      })
    }

    segments.push({
      key: section.key,
      kind: section.kind,
      name: section.name,
      startSec: section.startSec,
      endSec: section.endSec,
      fillStartSec: section.fillStartSec,
      leftPct,
      widthPct,
      clippedLeft,
      clippedRight,
      active,
      strength: Math.max(0.46, Math.min(0.84, section.confidence)),
      fillLeftPct,
      fillWidthPct,
      fillClippedLeft
    })
  }

  return { segments, boundaries }
}

type HorizontalBrowseDetailPhraseOverlayParams = {
  song: () => ISongInfo | null
  durationSeconds: () => number
  audioEditClips: () => readonly AudioEditClip[] | null | undefined
  previewGrid?: () => SongBeatGridMapV2 | null
  viewport: ReadonlyValue<{ startSec: number; durationSec: number }>
}

export const useHorizontalBrowseDetailPhraseOverlay = (
  params: HorizontalBrowseDetailPhraseOverlayParams
) => {
  const resolvedTimeline = useHorizontalBrowsePhraseTimeline(params)

  const hasDetailPhrases = computed(() => resolvedTimeline.value.sections.length > 0)

  const projection = computed(() => {
    const sections = resolvedTimeline.value.sections
    if (!sections.length) return { segments: [], boundaries: [] }
    return projectDetailPhrasesToViewport({
      sections,
      viewportStartSec: params.viewport.value.startSec,
      viewportDurationSec: params.viewport.value.durationSec
    })
  })

  const detailPhraseSegments = computed(() => projection.value.segments)
  const detailPhraseBoundaries = computed(() => projection.value.boundaries)

  return {
    hasDetailPhrases,
    detailPhraseSegments,
    detailPhraseBoundaries
  }
}
