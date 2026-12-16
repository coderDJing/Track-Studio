<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { formatTransitionTime } from '@shared/playerTime'
import { trackVstSpans } from '../../composables/mixtape/studioVstOverview'
import { useI18n } from 'vue-i18n'
import type { StudioTransitionEffect } from '@shared/mixtapeStudioTransitionFx'
import type { useMixtape } from '../../composables/useMixtape'
import type { useMixtapeStudioUi } from '../../composables/mixtape/useMixtapeStudioUi'
import { transitionMusicalClock } from '../../composables/mixtape/timelineBeatNavigation'
import { studioLaneStride } from '../../composables/mixtape/studioTimelineGeometry'
import { LANE_PADDING_TOP, TIMELINE_SIDE_PADDING_PX } from '../../composables/mixtape/constants'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
const { mix, studio } = defineProps<{
  mix: ReturnType<typeof useMixtape>
  studio: ReturnType<typeof useMixtapeStudioUi>
}>()
const { t } = useI18n()
type Span = {
  start: number
  end: number
  effect?: StudioTransitionEffect
  plugin?: { id: string; name: string; bypass: boolean }
  open: () => void
  transition: boolean
  key: string
  lane: number
}
const spans = computed(() => {
  const items = mix.laneTracks.value.flat()
  const visible: Span[] = []
  const pairs = new Map(
    (mix.display.showTransitionFx.value ? studio.studioRows.value : [])
      .filter((row) => row.items.length === 2)
      .map((row) => [JSON.stringify(row.items.map((i) => i.track.id)), row])
  )
  for (const item of items) {
    const { track, startSec, laneIndex: lane } = item
    if (track.fileMissing) continue
    const endSec = startSec + mix.resolveTrackDurationSeconds(track)
    if (mix.display.showTrackFx.value && track.studioTrackBlocks?.length) {
      const clock = transitionMusicalClock(item, mix.resolveTrackSourceDurationSeconds)
      const origin = clock.beatAt(startSec)
      for (const block of track.studioTrackBlocks) {
        visible.push({
          start: clock.timeAt(origin + block.startBeat),
          end: Math.min(endSec, clock.timeAt(origin + block.endBeat)),
          effect: block.effect,
          transition: false,
          key: JSON.stringify([track.id, block.id]),
          lane,
          open: () => studio.openStudioFxBlock(track.id, block.id)
        })
      }
    }
    if (mix.display.showTrackFx.value && track.studioVst?.length) {
      for (const { slot, index, spans } of trackVstSpans(
        track,
        startSec,
        endSec - startSec,
        mix.resolveTrackSourceDurationSeconds(track)
      )) {
        for (const span of spans) {
          visible.push({
            ...span,
            lane,
            transition: false,
            key: JSON.stringify(['vst', track.id, slot.id, span.start]),
            plugin: { id: slot.id, name: index + 1 + ' · ' + slot.name, bypass: slot.bypass },
            open: () => void studio.openStudioVst(track.id, slot.id, span)
          })
        }
      }
    }
    if (!track.studioTransitionFx) continue
    for (const [id, effects] of Object.entries(track.studioTransitionFx)) {
      const row = pairs.get(JSON.stringify([track.id, id]))
      if (!row) continue
      const next = row.items[1]
      const from = next.startSec
      const duration = Math.min(endSec, from + mix.resolveTrackDurationSeconds(next.track)) - from
      if (duration <= 0) continue
      for (const effect of effects) {
        const range = track.studioTransitionFxRanges?.[id]?.[effect]
        visible.push({
          key: JSON.stringify([track.id, id, effect]),
          lane,
          transition: true,
          effect,
          start: from + (range?.start ?? 0) * duration,
          end: from + (range?.end ?? 1) * duration,
          open: () => {
            studio.selectStudioTransition(row, track.id)
            studio.selectStudioCategory('effects')
            studio.transitionEffects.value?.select(effect)
          }
        })
      }
    }
  }
  return visible.sort((a, b) => a.start - b.start || a.end - b.end)
})
const nameOf = (item: Span) =>
  item.plugin?.name ?? t('mixtape.studio.transitionEffects.' + item.effect)
const labelOf = (item: Span) =>
  (item.plugin
    ? (item.plugin.bypass ? t('mixtape.studio.vstBypass') + ' · ' : '') + 'VST3'
    : t(item.transition ? 'mixtape.studio.fxPairTag' : 'mixtape.studio.fxTrackTag')) +
  ' · ' +
  nameOf(item)
const tags = computed(() => {
  const width = mix.timelineViewportWidth.value
  const scale = mix.resolveSampleTimelineScale()
  const offset = TIMELINE_SIDE_PADDING_PX - mix.timelineScrollLeft.value
  const height = mix.laneHeight.value
  const limit = Math.max(1, Math.min(3, Math.floor((height - 50) / 16)))
  type Tag = { end: number; labels: string[]; item: Span; items: Span[]; left: number; top: number }
  const rows = new Map<number, Tag[]>()
  const result: Tag[] = []
  for (const item of spans.value) {
    const left = Math.max(0, offset + item.start * scale)
    const end = Math.min(width, offset + item.end * scale)
    if (end <= left) continue
    const list = rows.get(item.lane) ?? []
    rows.set(item.lane, list)
    const available = list.findIndex((tag) => tag.end + 1 <= left)
    const row = available < 0 ? list.length : available
    const label = labelOf(item)
    if (row >= limit) {
      const prev = list[limit - 1]
      prev.labels.push(label)
      prev.items.push(item)
      prev.end = Math.max(prev.end, end)
      continue
    }
    const top =
      LANE_PADDING_TOP + studioLaneStride(height) * item.lane + (height >= 84 ? 35 : 19) + row * 16
    list[row] = {
      item,
      left,
      end: Math.min(width, Math.max(left + 8, end)),
      labels: [label],
      items: [item],
      top
    }
    result.push(list[row])
  }
  return result
})
const chooser = ref<HTMLElement>()
const choices = shallowRef<Span[]>([])
watch(spans, () => chooser.value?.hidePopover())
function choose(s: Span) {
  chooser.value?.hidePopover()
  s.open()
}
async function open(e: MouseEvent, items: Span[]) {
  if (e.shiftKey && items[0]) {
    void mix.startTransportFrom(items[0].start)
    return
  }
  if (e.altKey && items[0]) {
    mix.transitionAudio.seek(items[0].start)
    return
  }
  if (items.length === 1) return choose(items[0])
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
  choices.value = items
  await nextTick()
  const el = chooser.value
  if (!el) return
  el.showPopover()
  el.style.left =
    Math.max(6, Math.min(innerWidth - el.offsetWidth - 6, e.clientX || rect.left)) + 'px'
  el.style.top = Math.max(6, Math.min(innerHeight - el.offsetHeight - 6, rect.bottom + 2)) + 'px'
  el.querySelector('button')?.focus({ preventScroll: true })
}
function onTagKeydown(e: KeyboardEvent, items: Span[]) {
  if (e.ctrlKey || e.metaKey || e.altKey) return
  if (!e.shiftKey && !e.repeat && (e.code === 'Space' || e.key === ' ')) {
    if (items[0]) {
      e.preventDefault()
      e.stopPropagation()
      void mix.startTransportFrom(items[0].start)
    }
    return
  }
  const forward = e.key === 'ArrowRight' || e.code === 'BracketRight' || e.key === ']'
  const backward = e.key === 'ArrowLeft' || e.code === 'BracketLeft' || e.key === '['
  if (!forward && !backward && e.key !== 'Home' && e.key !== 'End') return
  const current = e.currentTarget as HTMLButtonElement | null
  const parent = current?.parentElement
  if (!current || !parent) return
  const all = [...parent.querySelectorAll<HTMLButtonElement>('button.fx-overview')]
  const idx = all.indexOf(current)
  if (idx < 0) return
  const next =
    e.key === 'Home' ? all[0] : e.key === 'End' ? all.at(-1) : all[idx + (forward ? 1 : -1)]
  if (!next || next === current) return
  e.preventDefault()
  e.stopPropagation()
  next.focus({ preventScroll: true })
}
function key(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault()
    chooser.value?.hidePopover()
    return
  }
  if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.code === 'Space' || e.key === ' ')) {
    const buttons = Array.from(chooser.value?.querySelectorAll('button') ?? [])
    const idx = buttons.findIndex((el) => el === document.activeElement)
    const pick = choices.value[idx]
    if (pick) {
      e.preventDefault()
      if (!e.repeat) void mix.startTransportFrom(pick.start)
    }
    return
  }
  if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key >= '1' && e.key <= '9') {
    const pick = choices.value[Number(e.key) - 1]
    if (pick) {
      e.preventDefault()
      choose(pick)
    }
    return
  }
  const down = e.key === 'ArrowDown' || e.code === 'BracketRight' || e.key === ']'
  const up = e.key === 'ArrowUp' || e.code === 'BracketLeft' || e.key === '['
  if (!down && !up && e.key !== 'Home' && e.key !== 'End') return
  const buttons = Array.from(chooser.value?.querySelectorAll('button') ?? [])
  if (!buttons.length) return
  const i = buttons.findIndex((el) => el === document.activeElement)
  e.preventDefault()
  const n =
    e.key === 'Home'
      ? 0
      : e.key === 'End'
        ? buttons.length - 1
        : (i + buttons.length + (down ? 1 : -1)) % buttons.length
  buttons[n]?.focus()
}
</script>
<template>
  <BubbleBoxTrigger
    v-for="tag in tags"
    :key="tag.item.key"
    tag="button"
    type="button"
    class="fx-overview"
    :class="{
      transition: tag.item.transition,
      plugin: tag.item.plugin,
      bypassed: tag.item.plugin?.bypass
    }"
    :data-overview-vst="tag.item.plugin?.id"
    :aria-haspopup="tag.items.length > 1 ? 'true' : undefined"
    :title="tag.labels.join(' / ')"
    :aria-label="tag.labels.join(' / ')"
    :data-overview-effect="tag.item.effect"
    :style="{ left: tag.left + 'px', width: tag.end - tag.left + 'px', top: tag.top + 'px' }"
    @pointerdown.stop
    @mousedown.stop
    @keydown="onTagKeydown($event, tag.items)"
    @click.stop="open($event, tag.items)"
  >
    <span>{{ nameOf(tag.item) }}</span
    ><b v-if="tag.labels.length > 1">+{{ tag.labels.length - 1 }}</b>
  </BubbleBoxTrigger>
  <div
    ref="chooser"
    popover="auto"
    class="fx-chooser"
    @pointerdown.stop
    @mousedown.stop
    @click.stop
    @keydown.stop="key"
  >
    <BubbleBoxTrigger
      v-for="(s, idx) in choices"
      :key="s.key"
      tag="button"
      wrapper-tag="div"
      type="button"
      :title="labelOf(s)"
      :data-choose-fx="s.key"
      @click="choose(s)"
    >
      <time>{{ formatTransitionTime(s.start) }} – {{ formatTransitionTime(s.end) }}</time>
      <span>{{ labelOf(s) }}</span>
      <kbd v-if="idx < 9" class="fx-choice-kbd" aria-hidden="true">{{ idx + 1 }}</kbd>
    </BubbleBoxTrigger>
  </div>
</template>
<style scoped>
.fx-chooser {
  position: fixed;
  inset: auto;
  margin: 0;
  padding: 4px;
  max-height: min(40vh, 265px);
  width: min(310px, 92vw);
  overflow: auto;
  background: var(--bg-elev);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 4px;
}
.fx-chooser button {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 6px;
  height: 25px;
  font: inherit;
  font-size: 12px;
  white-space: nowrap;
  color: inherit;
  background: transparent;
  border: 0;
  border-radius: 2px;
  cursor: pointer;
}
.fx-chooser time {
  color: var(--text-secondary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.fx-chooser button:is(:hover, :focus-visible) {
  background: color-mix(in srgb, var(--studio-sample) 14%, var(--bg-elev));
  outline: 1px solid var(--studio-sample);
  outline-offset: -1px;
}
.fx-overview.plugin {
  --ink: var(--studio-sample);
}
.fx-overview.bypassed {
  --ink: var(--text-secondary);
  border-style: dashed;
}
.fx-overview {
  position: absolute;
  pointer-events: auto;
  --ink: var(--studio-amber);
  color: var(--text);
  display: flex;
  align-items: center;
  gap: 4px;
  height: 15px;
  box-sizing: border-box;
  border-radius: 2px;
  border: 1px solid color-mix(in srgb, var(--ink) 68%, var(--bg-elev));
  border-left: 3px solid var(--ink);
  background: color-mix(in srgb, var(--ink) 17%, var(--bg-elev));
  padding: 0 3px;
  white-space: nowrap;
  overflow: hidden;
  font: inherit;
  font-size: 10px;
  line-height: 13px;
  cursor: pointer;
}
.fx-overview.transition {
  --ink: var(--studio-transition);
}
.fx-overview:is(:hover, :focus-visible) {
  outline: 1px solid var(--ink);
  z-index: 2;
}
span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
b {
  font-variant-numeric: tabular-nums;
  margin-left: auto;
}
.fx-choice-kbd {
  margin-left: auto;
  font: inherit;
  font-size: 10px;
  color: var(--text-secondary);
  opacity: 0.75;
}
</style>
