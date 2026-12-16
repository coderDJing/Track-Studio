<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue'
import MixtapePhraseEdges from './MixtapePhraseEdges.vue'
import MixtapePhraseMenu from './MixtapePhraseMenu.vue'
import { phraseSourcePoint } from '../../composables/mixtape/studioPhraseChanges'
import { useI18n } from 'vue-i18n'
import { formatPlayerTime } from '@shared/playerTime'
import type { MixtapeTrack } from '../../composables/mixtape/types'
import { studioTrackPhrases } from '../../composables/mixtape/studioTrackPhrases'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
const { track, duration, origin, selectedStart } = defineProps<{
  track: MixtapeTrack
  duration: number
  selectedStart?: number
  origin: number
}>()
const emit = defineEmits<{
  select: [id: string, phrase: ReturnType<typeof studioTrackPhrases>[number]]
  loop: [id: string, phrase: ReturnType<typeof studioTrackPhrases>[number]]
}>()
const { t } = useI18n()
const phrases = computed(() => studioTrackPhrases(track, duration))
type Phrase = (typeof phrases.value)[number]
const railEl = shallowRef<HTMLElement | null>(null)
const menu = shallowRef<{
  index: number
  x: number
  y: number
  source: number
  local: number
  free: boolean
  label: string
}>()
watch(
  () => [track.id, track.studioPhrases, track.studioSongStructure],
  () => {
    menu.value = undefined
  }
)
function openMenu(event: MouseEvent, p: Phrase) {
  const rail =
    railEl.value ??
    (event.currentTarget as HTMLElement | null)?.closest<HTMLElement>('.phrase-rail')
  if (!rail) return
  const rect = rail.getBoundingClientRect()
  const left = rect.left + p.left * rect.width
  const width = p.width * rect.width
  const keyboard = event.clientX === 0 && event.clientY === 0
  const x = keyboard ? left + width / 2 : event.clientX
  const y = keyboard ? rect.bottom : event.clientY
  const point = phraseSourcePoint(track, duration, p, (x - left) / Math.max(1, width), event.altKey)
  menu.value = { index: p.index, x, y, ...point, free: event.altKey, label: p.label }
}
function openMenuAtPhrase(p: Phrase, atStartEdge = false) {
  const rail = railEl.value
  if (!rail) return
  const rect = rail.getBoundingClientRect()
  const left = rect.left + p.left * rect.width
  const width = p.width * rect.width
  const x = atStartEdge ? left : left + width / 2
  const y = rect.bottom
  const ratio = atStartEdge ? 0 : 0.5
  const point = phraseSourcePoint(track, duration, p, ratio, false)
  menu.value = { index: p.index, x, y, ...point, free: false, label: p.label }
}
function phraseBars(p: Phrase) {
  const bpm = Number(track.originalBpm ?? track.bpm)
  if (!Number.isFinite(bpm) || bpm <= 0) return 0
  return Math.max(1, Math.round(((p.end - p.start) * bpm) / 240))
}
function handlePhraseClick(event: MouseEvent, p: Phrase) {
  if (event.shiftKey) emit('loop', track.id, p)
  else emit('select', track.id, p)
}
function onPhraseRailWheel(event: WheelEvent) {
  if (phrases.value.length < 2) return
  if (
    !event.altKey &&
    Math.abs(event.deltaX) <= Math.abs(event.deltaY) &&
    selectedStart === undefined
  )
    return
  const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
  if (!delta) return
  event.preventDefault()
  const curIdx =
    selectedStart === undefined
      ? -1
      : phrases.value.findIndex((p) => Math.abs(p.start - selectedStart) < 0.01)
  const nextIdx =
    curIdx < 0
      ? delta > 0
        ? 0
        : phrases.value.length - 1
      : Math.max(0, Math.min(phrases.value.length - 1, curIdx + (delta > 0 ? 1 : -1)))
  const target = phrases.value[nextIdx]
  if (target && nextIdx !== curIdx) emit('select', track.id, target)
}
function handlePhraseKeyDown(event: KeyboardEvent, index: number) {
  if (event.metaKey || event.ctrlKey || event.altKey) return
  const current = phrases.value[index]
  if (current && event.shiftKey && event.key === 'Enter') {
    event.preventDefault()
    event.stopPropagation()
    emit('loop', track.id, current)
    return
  }
  if (event.shiftKey) return
  if (current && (event.key === 'l' || event.key === 'L')) {
    event.preventDefault()
    event.stopPropagation()
    emit('loop', track.id, current)
    return
  }
  if (
    current &&
    (event.key === 'e' || event.key === 'E' || event.key === 'm' || event.key === 'M')
  ) {
    event.preventDefault()
    event.stopPropagation()
    openMenuAtPhrase(current)
    return
  }
  if (current && event.key === ' ') {
    event.preventDefault()
    event.stopPropagation()
    emit('select', track.id, current)
    return
  }
  let nextIndex: number
  if (event.key >= '1' && event.key <= '9') {
    const picked = Number(event.key) - 1
    if (picked >= phrases.value.length) return
    nextIndex = picked
  } else if (event.key === 'ArrowRight' || event.code === 'BracketRight' || event.key === ']')
    nextIndex = Math.min(phrases.value.length - 1, index + 1)
  else if (event.key === 'ArrowLeft' || event.code === 'BracketLeft' || event.key === '[')
    nextIndex = Math.max(0, index - 1)
  else if (event.key === 'PageDown') nextIndex = Math.min(phrases.value.length - 1, index + 2)
  else if (event.key === 'PageUp') nextIndex = Math.max(0, index - 2)
  else if (event.key === 'Home') nextIndex = 0
  else if (event.key === 'End') nextIndex = phrases.value.length - 1
  else return
  if (nextIndex === index) return
  event.preventDefault()
  event.stopPropagation()
  const target = phrases.value[nextIndex]
  if (!target) return
  emit('select', track.id, target)
  const rail = (event.currentTarget as HTMLElement | null)?.closest('.phrase-rail')
  const buttons = rail?.querySelectorAll<HTMLButtonElement>('button[data-phrase]')
  buttons?.[nextIndex]?.focus({ preventScroll: true })
}
function hint(p: Phrase) {
  const title = t('mixtape.studio.selectPhrase', {
    section: p.label,
    time: formatPlayerTime(origin + p.start)
  })
  const bars = phraseBars(p)
  const withBars = bars > 0 ? `${title} · ${t('mixtape.studio.autoMixCount', { n: bars })}` : title
  const time =
    p.fillStart === undefined
      ? withBars
      : withBars + ' · Fill ' + formatPlayerTime(origin + p.fillStart)
  const label = track.studioPhrases ? time + ' · ' + t('mixtape.studio.phraseCustom') : time
  return label + ' · ' + t('mixtape.studio.phrasePopup')
}
</script>
<template>
  <div v-if="phrases.length" ref="railEl" class="phrase-rail" @wheel="onPhraseRailWheel">
    <BubbleBoxTrigger
      v-for="(p, idx) in phrases"
      :key="p.start"
      tag="button"
      type="button"
      :data-phrase="p.kind"
      :aria-pressed="selectedStart === p.start"
      :style="{
        left: p.left * 100 + '%',
        width: p.width * 100 + '%',
        '--ink': 'var(--structure-' + p.role + ')'
      }"
      :title="hint(p)"
      :aria-label="hint(p)"
      @pointerdown.stop
      @mousedown.stop
      @click.stop="handlePhraseClick($event, p)"
      @keydown="handlePhraseKeyDown($event, idx)"
      @contextmenu.prevent.stop="openMenu($event, p)"
      @dblclick.stop="emit('loop', track.id, p)"
    >
      <i
        v-if="p.fillStart !== undefined"
        class="phrase-fill"
        aria-hidden="true"
        :style="{ width: (100 * (p.end - p.fillStart)) / (p.end - p.start) + '%' }"
      />
      <span>{{ p.label }}</span>
    </BubbleBoxTrigger>
    <MixtapePhraseEdges
      v-if="phrases.length > 1"
      :track="track"
      :duration="duration"
      :origin="origin"
      :phrases="phrases"
      @menu="openMenu"
      @menu-edge="openMenuAtPhrase($event, true)"
    />
    <MixtapePhraseMenu
      v-if="menu"
      :key="menu.index"
      :at="menu"
      :track="track"
      :duration="duration"
      :origin="origin"
      @close="menu = undefined"
    />
  </div>
</template>
<style scoped lang="scss">
@use '../../styles/structurePalette' as palette;
.phrase-rail {
  @include palette.dark;
  position: relative;
  width: 100%;
  height: 17px;
  overflow: hidden;
  font-size: 10px;
}
button {
  position: absolute;
  height: 100%;
  overflow: hidden;
  padding: 0;
  text-align: start;
  white-space: nowrap;
  text-overflow: ellipsis;
  font: inherit;
  color: var(--text);
  border: 0;
  border-left: 2px solid var(--ink);
  background: color-mix(in srgb, var(--ink) 29%, var(--bg));
  cursor: pointer;
}
button span {
  display: block;
  position: relative;
  padding-inline: 4px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.phrase-fill {
  position: absolute;
  pointer-events: none;
  inset: 0 0 0 auto;
  border-inline-start: 1px solid var(--ink);
  background: repeating-linear-gradient(135deg, transparent 0 2px, var(--structure-fill) 2px 3px);
  opacity: 0.33;
}
button[aria-pressed='true'] {
  box-shadow: inset 0 -2px var(--ink);
  background: color-mix(in srgb, var(--ink) 50%, var(--bg));
}
:global(.theme-light .phrase-rail) {
  @include palette.light;
}
button:hover,
button:focus-visible {
  background: color-mix(in srgb, var(--ink) 55%, var(--bg));
}
</style>
