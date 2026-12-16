<script setup lang="ts">
import type { RhythmSide } from '@shared/mixtapeRhythmFx'
import { computed, shallowRef } from 'vue'
import type { useMixtape } from '@renderer/composables/useMixtape'
import type { MixtapeGainEnvelopeEditor } from '@renderer/composables/mixtape/useGainEnvelopeEditor'
import type { HandoffLane, TransitionPair } from '@renderer/composables/mixtape/transitionPresets'
import { buildTrackRuntimeTempoSnapshot } from '@renderer/composables/mixtape/trackRuntimeTempoSnapshot'
import {
  pairedCurveSwitches,
  moveCurveSwitch,
  type PairedSwitch
} from '@renderer/composables/mixtape/transitionCurveSwitch'
import MixtapeRhythmCurveRows from './MixtapeRhythmCurveRows.vue'
import MixtapeCurveSwitchHandle from './MixtapeCurveSwitchHandle.vue'
import MixtapeTransitionCurveRow from './MixtapeTransitionCurveRow.vue'

const props = defineProps<{
  mix: ReturnType<typeof useMixtape>
  editor: MixtapeGainEnvelopeEditor
  pair: TransitionPair
  stem: boolean
  disabled: boolean
}>()
defineEmits<{ editRhythm: [side: RhythmSide] }>()
const lanes = computed<HandoffLane[]>(() =>
  props.stem ? ['vocal', 'inst', 'bass', 'drums'] : ['high', 'mid', 'low']
)
const sides = computed(() =>
  [props.pair.outgoing, props.pair.incoming].flatMap((id) => {
    const item = props.mix.laneTracks.value.flat().find((item) => item.track.id === id)
    if (!item) return []
    const snapshot = buildTrackRuntimeTempoSnapshot({
      track: item.track,
      sourceDurationSec: props.mix.resolveTrackSourceDurationSeconds(item.track)
    })
    return [{ item, duration: snapshot.baseDurationSec, cuts: snapshot.timeMapInput.localCuts }]
  })
)
const switches = computed(() =>
  Object.fromEntries(
    lanes.value.map((lane) => [lane, pairedCurveSwitches(sides.value, lane, props.pair)])
  )
)
const gesture = shallowRef<{ pair: PairedSwitch; time: number }>()
const preview = computed(
  () => gesture.value && moveCurveSwitch(gesture.value.pair, gesture.value.time)
)
function commit(pair: PairedSwitch, time: number) {
  gesture.value = undefined
  if (!props.disabled && switches.value[pair.lane].includes(pair))
    void props.editor.editComparisonCurves(pair.lane, moveCurveSwitch(pair, time))
}
const beats = computed(() => {
  const out = sides.value[0]
  return out
    ? props.editor
        .trackBeatTimes(out.item, props.mix.resolveTrackDurationSeconds(out.item.track))
        .filter((t) => t >= props.pair.start && t <= props.pair.end)
    : []
})
const cursor = computed(
  () => (props.mix.playheadSec.value - props.pair.start) / (props.pair.end - props.pair.start)
)
function seekCompareRows(event: PointerEvent) {
  if (!event.altKey || event.button !== 0 || !(props.pair.end > props.pair.start)) return
  const el = event.currentTarget as HTMLElement | null
  if (!el) return
  const rect = el.getBoundingClientRect()
  const plotLeft = rect.left + 52
  const plotWidth = rect.width - 52
  if (!(plotWidth > 0)) return
  event.preventDefault()
  event.stopPropagation()
  const ratio = Math.max(0, Math.min(1, (event.clientX - plotLeft) / plotWidth))
  props.mix.transitionAudio.seek(props.pair.start + ratio * (props.pair.end - props.pair.start))
}
function wheelCompareRows(event: WheelEvent) {
  if (!event.altKey || !(props.pair.end > props.pair.start)) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  event.preventDefault()
  event.stopPropagation()
  const beatSpan = beats.value.length >= 2 ? Math.max(0.1, beats.value[1] - beats.value[0]) : 0.5
  const stepSec = (event.shiftKey ? beatSpan * 0.25 : beatSpan) * (delta > 0 ? 1 : -1)
  const base = Math.max(props.pair.start, Math.min(props.pair.end, props.mix.playheadSec.value))
  props.mix.transitionAudio.seek(
    Math.max(props.pair.start, Math.min(props.pair.end, base + stepSec))
  )
}
</script>
<template>
  <div class="compare-curves" :aria-label="mix.t('mixtape.audition.curves')">
    <section v-for="({ item, duration, cuts }, i) in sides" :key="item.track.id">
      <header>
        <span>{{ i === 0 ? 'A' : 'B' }}</span
        >{{ mix.resolveTrackTitle(item.track) }}
      </header>
      <div class="compare-rows" @pointerdown.capture="seekCompareRows" @wheel="wheelCompareRows">
        <MixtapeTransitionCurveRow
          v-for="lane in lanes"
          :key="lane"
          v-bind="{ item, duration, cuts, range: pair, lane, beats, disabled }"
          :snap="editor.envelopeSnapEnabled.value"
          :preview="
            gesture?.pair.lane === lane
              ? preview?.find((edit) => edit.track === item.track)?.after
              : undefined
          "
          @edit="
            (before, after) =>
              editor.editComparisonCurves(lane, [{ track: item.track, duration, before, after }])
          "
        >
          <MixtapeCurveSwitchHandle
            v-for="cut in switches[lane]"
            :key="cut.time"
            :cut="cut"
            :range="pair"
            :beats="beats"
            :disabled="disabled"
            :snap="editor.envelopeSnapEnabled.value"
            :time="gesture?.pair === cut ? gesture.time : cut.time"
            @preview="(time) => (gesture = { pair: cut, time })"
            @cancel="gesture = undefined"
            @commit="(time) => commit(cut, time)"
          />
        </MixtapeTransitionCurveRow>
        <MixtapeRhythmCurveRows
          v-if="item.track.pumpRanges?.length || item.track.riserRanges?.length"
          :item="item"
          :range="pair"
          :beats="editor.trackBeatTimes(item, mix.resolveTrackDurationSeconds(item.track))"
          @edit="$emit('editRhythm', item.track.id === pair.outgoing ? 'outgoing' : 'incoming')"
        />
        <div class="cursor-area" aria-hidden="true">
          <i v-if="cursor >= 0 && cursor <= 1" :style="{ left: cursor * 100 + '%' }" />
        </div>
      </div>
    </section>
  </div>
</template>
<style scoped>
.compare-curves {
  flex: none;
  max-height: 31vh;
  overflow: auto;
  overscroll-behavior: contain;
  background: var(--bg-elev);
  border-top: 1px solid var(--border);
  padding: 2px 12px 4px;
}
.compare-curves header {
  display: flex;
  align-items: center;
  gap: 7px;
  height: 20px;
  font-size: 11px;
  color: var(--text);
  font-weight: 600;
}
.compare-curves header span {
  color: var(--text-weak);
  min-width: 13px;
  text-align: center;
  border: 1px solid var(--border);
  border-radius: 3px;
  font-size: 10px;
}
.compare-rows {
  position: relative;
}
.cursor-area {
  position: absolute;
  pointer-events: none;
  inset: 0 0 0 52px;
}
.cursor-area i {
  position: absolute;
  inset-block: 0;
  border-left: 1px solid var(--accent);
}
</style>
