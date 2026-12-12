import { isSampleLaneIndex } from '@shared/mixtapeSampleClips'
import { sampleRowLayout, type SampleView } from './studioSampleViews'
import { computed, ref, shallowRef, reactive, watch } from 'vue'
import { LANE_GAP } from './constants'
import {
  STUDIO_SAMPLE_LANE_HEIGHT,
  studioLaneSizes,
  studioViewportScale
} from './studioTimelineGeometry'
import { studioCurveViews, type StudioCurveView } from './studioTransitionControls'

export function useStudioDisplay() {
  const prefix = 'mixtape.studio.'
  function toggle(key: string, initial: boolean) {
    const saved = localStorage.getItem(prefix + key)
    const value = ref(saved === null ? initial : saved === 'open')
    watch(value, (enabled) => localStorage.setItem(prefix + key, enabled ? 'open' : 'closed'))
    return value
  }
  const savedStems = Number(localStorage.getItem(prefix + 'stemView'))
  const stemView = ref<1 | 2 | 4>(savedStems === 1 || savedStems === 2 ? savedStems : 4)
  watch(stemView, (count) => localStorage.setItem(prefix + 'stemView', String(count)))
  const savedHeight = Number(localStorage.getItem(prefix + 'laneHeight'))
  const laneSize = ref(studioLaneSizes.includes(savedHeight) ? savedHeight : 0)
  watch(laneSize, (height) => localStorage.setItem(prefix + 'laneHeight', String(height)))
  const sampleRows = ref([0, 1])
  const sampleViews = reactive(new Map<string, SampleView>())
  const placements = shallowRef<ReadonlyMap<string, number>>(new Map())
  const sampleFxId = ref('')
  const layout = computed(() =>
    sampleRowLayout(sampleRows.value, placements.value, sampleViews, sampleFxId.value)
  )
  const sampleExtra = computed(() => layout.value.extra)
  const rowMetrics = (row: number) => layout.value.metrics.get(row)
  const sampleLaneCount = ref(2)
  const requiredSampleLanes = ref(1)
  const saved = localStorage.getItem(prefix + 'curveView')
  const studioCurveView = ref<StudioCurveView>(
    studioCurveViews.find((value) => value === saved) ?? 'volume'
  )
  watch(studioCurveView, (value) => localStorage.setItem(prefix + 'curveView', value))
  return {
    stemView,
    laneSize,
    isolateCurve: ref(false),
    showInput: toggle('inputLane', false),
    importLane: ref(0),
    sampleRows,
    sampleFxId,
    sampleViews,
    sampleArea: computed(
      () => sampleRows.value.length * (STUDIO_SAMPLE_LANE_HEIGHT + LANE_GAP) + sampleExtra.value
    ),
    placements,
    rowMetrics,
    sampleExtra,
    sampleHeight: (row: number) => rowMetrics(row)?.height + 'px',
    sampleLaneCount,
    requiredSampleLanes,
    setSampleCount(count: number) {
      if (isSampleLaneIndex(count - 1) && count >= requiredSampleLanes.value)
        sampleLaneCount.value = count
    },
    droppingSample: ref(false),
    scaleForHeight: (height: number, lanes: number, expanded: boolean) =>
      studioViewportScale(
        height - sampleExtra.value,
        lanes,
        expanded,
        laneSize.value,
        sampleRows.value.length
      ),
    showTrackFx: toggle('showTrackFx', true),
    showTransitionFx: toggle('showTransitionFx', true),
    showGrid: toggle('showBeatLines', true),
    collapseSamples: toggle('collapseSamples', false),
    wheelZoom: toggle('wheelZoom', false),
    followTransition: toggle('followTransition', false),
    showMarkers: toggle('showMarkers', true),
    keepZoom: toggle('keepTransitionZoom', false),
    carouselVisible: toggle('coverView', false),
    showCueMarkers: toggle('showCues', true),
    showPhrases: toggle('showPhrases', true),
    showTrackTime: toggle('showTrackTime', false),
    showClipRuler: toggle('showClipRuler', true),
    showBars: toggle('showBars', false),
    studioCurveView
  }
}
