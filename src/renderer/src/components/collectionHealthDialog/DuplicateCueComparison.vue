<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { t } from '@renderer/utils/translate'
import { resolveSongHotCueLabel } from '@shared/hotCues'
import { formatSongMemoryCueTime } from '@shared/memoryCues'
import {
  cueAudioPosition,
  planDuplicateCues,
  type CueChoices,
  type CueConflict,
  type CuePointRef,
  type CuePreview
} from '@shared/duplicateCueMerge'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import CueWaveLane from './DuplicateCueWaveLane.vue'

const props = defineProps<{ group: CuePreview; choices: CueChoices; busy: boolean }>()
defineSlots<{
  decision(props: { conflict: CueConflict; times: (number | undefined)[] }): unknown
}>()
type Item = { point: CuePointRef; other?: CuePointRef; conflict?: CueConflict }
const key = (p: CuePointRef) => [p.member, p.kind, p.index].join('/')
const items = computed<Item[]>(() => {
  const plan = planDuplicateCues(props.group.members, props.choices)
  const differences: Item[] = plan.conflicts.map((c) => ({
    point: c.incomingPoint,
    other: c.currentPoint,
    conflict: c
  }))
  const seen = new Set(differences.map((item) => key(item.point)))
  const add = (point: CuePointRef) => {
    if (seen.has(key(point))) return
    seen.add(key(point))
    differences.push({ point })
  }
  for (const addition of plan.additions) add(addition.point)
  // A shifted point may coincide with a point already on the keeper.
  // Its source and destination should still be available for audition.
  if (props.group.aligned)
    props.group.members.forEach((m, member) => {
      if (!m.shiftMs || !m.cues) return
      for (const kind of ['hotCues', 'memoryCues'] as const) {
        m.cues[kind].forEach((_, index) => add({ member, kind, index }))
      }
    })
  return differences
})
const selected = ref('')
const index = computed(() =>
  Math.max(
    0,
    items.value.findIndex((item) => key(item.point) === selected.value)
  )
)
const active = computed(() => items.value[index.value])
const previewOnKeeper = ref(false)
watch(
  () => active.value && key(active.value.point),
  () => {
    previewOnKeeper.value = false
  }
)
const move = (step: number) => {
  const next = items.value[index.value + step]
  if (next) selected.value = key(next.point)
}
const cue = (p: CuePointRef) => props.group.members[p.member].cues?.[p.kind][p.index]
const mappedTime = computed(() => {
  const point = active.value?.point
  if (!point || !props.group.aligned) return ''
  const member = props.group.members[point.member]
  const source = member.originalCues?.[point.kind][point.index]
  const target = cue(point)
  if (!source || !target || !member.shiftMs) return ''
  const format = (c: typeof source, basis?: number) => {
    const { sec, loopEndSec } = cueAudioPosition(c, basis)
    return (
      formatSongMemoryCueTime(sec) + (c.isLoop ? ' – ' + formatSongMemoryCueTime(loopEndSec) : '')
    )
  }
  return t('collectionHealth.copyQuality.mapped', {
    from: format(source, member.timeBasisSec),
    to: format(target, props.group.members[0].timeBasisSec)
  })
})
const pointName = (p: CuePointRef) => {
  const c = cue(p)
  return c && 'slot' in c ? 'Hot Cue ' + resolveSongHotCueLabel(c.slot) : 'Memory Cue'
}
const lanes = computed(() => {
  const item = active.value
  if (!item) return []
  const mapped = !!item.other && !!mappedTime.value && previewOnKeeper.value
  const lanes = [
    {
      point: item.point,
      onKeeper: mapped,
      label: mapped ? t('collectionHealth.copyQuality.destination') : pointName(item.point)
    }
  ]
  if (item.other)
    lanes.unshift({ point: item.other, onKeeper: false, label: pointName(item.other) })
  else if (props.group.aligned && props.group.members[0].cues && item.point.member !== 0)
    lanes.unshift({
      point: item.point,
      onKeeper: true,
      label: t(
        mappedTime.value
          ? 'collectionHealth.copyQuality.destination'
          : 'collectionHealth.cues.samePosition'
      )
    })
  return lanes
})
const times = computed(() =>
  lanes.value.map(({ point }) => {
    const c = cue(point)
    return c && cueAudioPosition(c, props.group.members[0].timeBasisSec).sec
  })
)
const laneKey = computed(
  () =>
    props.group.token +
    ':' +
    lanes.value.map((lane) => key(lane.point) + '/' + lane.onKeeper).join(':')
)
const delta = computed(() => {
  if (
    !active.value?.conflict ||
    !props.group.aligned ||
    times.value[0] === undefined ||
    times.value[1] === undefined
  )
    return ''
  const difference = times.value[1] - times.value[0]
  if (Math.abs(difference) < 0.001) return t('collectionHealth.cues.sameTime')
  return t(difference > 0 ? 'collectionHealth.cues.later' : 'collectionHealth.cues.earlier', {
    seconds: Math.abs(difference).toFixed(3)
  })
})
</script>
<template>
  <section v-if="active" class="comparison">
    <header>
      <div class="point-title">
        <strong>{{ pointName(active.point) }}</strong
        ><span v-if="mappedTime" class="delta">{{ mappedTime }}</span>
        <span v-if="delta" class="delta">{{ delta }}</span>
      </div>
      <div class="review-tools">
        <button
          v-if="active.conflict && mappedTime"
          type="button"
          class="audition-switch"
          :aria-pressed="previewOnKeeper"
          :disabled="busy"
          @click="previewOnKeeper = !previewOnKeeper"
        >
          {{
            t(
              previewOnKeeper
                ? 'collectionHealth.copyQuality.original'
                : 'collectionHealth.copyQuality.preview'
            )
          }}
        </button>
        <span class="listen-hint">{{ t('collectionHealth.cues.clickWave') }}</span>
        <nav v-if="items.length > 1">
          <BubbleBoxTrigger tag="span" :title="t('collectionHealth.cues.previous')"
            ><button
              type="button"
              :aria-label="t('collectionHealth.cues.previous')"
              :disabled="busy || index === 0"
              @click="move(-1)"
            >
              <i class="arrow prev" aria-hidden="true"></i></button
          ></BubbleBoxTrigger>
          <span>{{ index + 1 }} / {{ items.length }}</span>
          <BubbleBoxTrigger tag="span" :title="t('collectionHealth.cues.next')"
            ><button
              type="button"
              :aria-label="t('collectionHealth.cues.next')"
              :disabled="busy || index + 1 === items.length"
              @click="move(1)"
            >
              <i class="arrow" aria-hidden="true"></i></button
          ></BubbleBoxTrigger>
        </nav>
      </div>
    </header>
    <div :key="laneKey" class="lanes">
      <CueWaveLane
        v-for="lane in lanes"
        :key="key(lane.point) + lane.onKeeper"
        :group="group"
        :point="lane.point"
        :on-keeper="lane.onKeeper"
        :label="lane.label"
        :busy="busy"
      />
    </div>
    <slot v-if="active.conflict" name="decision" :conflict="active.conflict" :times="times" />
  </section>
</template>
<style scoped>
.comparison {
  margin: 20px 0 0;
  color: var(--text);
}
header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding-bottom: 9px;
}
.point-title {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 5px 12px;
}
.point-title strong {
  font-size: 16px;
  line-height: 1.3;
}
.delta {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--text-secondary);
}
.review-tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}
.audition-switch {
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--accent-text);
  font: inherit;
  padding: 3px 7px;
  border-radius: 4px;
  cursor: pointer;
}
.audition-switch:hover {
  background: var(--hover);
}
.listen-hint {
  color: var(--text-secondary);
  font-size: 12px;
}
nav {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--text-secondary);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
nav button {
  appearance: none;
  display: grid;
  place-items: center;
  width: 26px;
  height: 24px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg-elev);
  color: var(--text);
  cursor: pointer;
}
nav button:hover:enabled {
  background: var(--hover);
}
nav button:disabled {
  opacity: 0.4;
  cursor: default;
  pointer-events: none;
}
nav button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.arrow {
  width: 6px;
  height: 6px;
  border-top: 1.5px solid currentColor;
  border-right: 1.5px solid currentColor;
  transform: rotate(45deg);
}
.prev {
  transform: rotate(-135deg);
}
.lanes {
  background: var(--bg-elev);
  border: 1px solid var(--border);
  border-radius: 7px;
}
</style>
