<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatPlayerTime, formatTransitionTime } from '@shared/playerTime'
import type { StudioTrackBlock, StudioTransitionEffect } from '@shared/mixtapeStudioTransitionFx'
import type { TimelineTrackLayout } from '../../composables/mixtape/types'
import type { useMixtape } from '../../composables/useMixtape'
import type { useMixtapeStudioUi } from '../../composables/mixtape/useMixtapeStudioUi'
import { trackVstSpans } from '../../composables/mixtape/studioVstOverview'
import { transitionMusicalClock } from '../../composables/mixtape/timelineBeatNavigation'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
const { mix, studio, item, label } = defineProps<{
  mix: ReturnType<typeof useMixtape>
  studio: ReturnType<typeof useMixtapeStudioUi>
  item: TimelineTrackLayout
  label: string
}>()
const { t } = useI18n()
const panel = ref<HTMLElement>()
const opened = ref(false)
const disabled = computed(
  () =>
    mix.outputRunning.value ||
    studio.presetBusy.value ||
    studio.trackFx.busy.value ||
    studio.fxRecorder.active.value ||
    studio.recorder.armed.value
)
const track = computed(() => item.track)
const activeFxCount = computed(
  () =>
    (track.value.studioTrackBlocks?.length ?? 0) +
    (track.value.studioVst?.filter((slot) => !slot.bypass).length ?? 0)
)
function locateTrack() {
  panel.value?.hidePopover()
  mix.locateTrackOnTimeline(track.value.id)
}
const name = (effect: StudioTransitionEffect) => t('mixtape.studio.transitionEffects.' + effect)
const rows = computed(() => {
  if (!opened.value) return []
  const clock = transitionMusicalClock(item, mix.resolveTrackSourceDurationSeconds)
  const origin = clock.beatAt(item.startSec)
  return [...(track.value.studioTrackBlocks ?? [])]
    .sort((a, b) => a.startBeat - b.startBeat)
    .map((block) => {
      const start = clock.timeAt(origin + block.startBeat),
        end = clock.timeAt(origin + block.endBeat)
      const time = formatPlayerTime(start) + ' – ' + formatPlayerTime(end)
      return { block, start, end, time, name: name(block.effect) }
    })
})
const inserts = computed(() => {
  if (!opened.value) return []
  const song = track.value
  return trackVstSpans(
    song,
    item.startSec,
    mix.resolveTrackDurationSeconds(song),
    mix.resolveTrackSourceDurationSeconds(song)
  ).flatMap(({ index, slot, spans }) => {
    const label = index + 1 + ' · ' + slot.name
    const name = slot.bypass ? t('mixtape.studio.vstBypass') + ' · ' + label : label
    return (spans.length ? spans : [undefined]).map((span, i) => ({
      key: slot.id + ':' + i,
      id: slot.id,
      name,
      span,
      bypass: slot.bypass,
      time: span
        ? formatTransitionTime(span.start) + ' – ' + formatTransitionTime(span.end)
        : t(slot.range ? 'mixtape.studio.vstTrimmed' : 'mixtape.studio.vstFull')
    }))
  })
})
function openVst(row?: (typeof inserts.value)[number]) {
  if (disabled.value) return
  panel.value?.hidePopover()
  void studio.openStudioVst(track.value.id, row?.id, row?.span)
}
const pairs = computed(() =>
  !opened.value
    ? []
    : studio.studioRows.value.flatMap((row) => {
        if (row.items.length !== 2 || row.items[0].track.id !== track.value.id) return []
        const incoming = row.items[1]
        return (track.value.studioTransitionFx?.[incoming.track.id] ?? []).map((effect) => ({
          row,
          effect,
          time: formatPlayerTime(incoming.startSec),
          title: mix.resolveTrackTitle(incoming.track)
        }))
      })
)
function toggle(event: MouseEvent) {
  const menu = panel.value
  if (!menu) return
  if (menu.matches(':popover-open')) return menu.hidePopover()
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  opened.value = true
  menu.style.left = rect.left + 'px'
  menu.style.top = rect.bottom + 4 + 'px'
  menu.showPopover()
  menu.scrollTop = 0
  requestAnimationFrame(() => {
    if (!menu.matches(':popover-open')) return
    menu.querySelector<HTMLElement>('button:enabled')?.focus({ preventScroll: true })
    menu.style.top =
      Math.max(6, Math.min(rect.bottom + 4, innerHeight - menu.offsetHeight - 8)) + 'px'
    menu.style.left = Math.max(6, Math.min(rect.left, innerWidth - menu.offsetWidth - 6)) + 'px'
  })
}
function key(e: KeyboardEvent) {
  const el = panel.value
  if (!el) return
  if (e.key === 'Escape') {
    e.preventDefault()
    el.hidePopover()
    return
  }
  if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat && !disabled.value) {
    if (e.key === '1' || e.key === '2' || e.key === '3') {
      e.preventDefault()
      automate(trackAutomation[Number(e.key) - 1])
      return
    }
    if (e.code === 'KeyV') {
      e.preventDefault()
      openVst()
      return
    }
    if (e.code === 'KeyE') {
      e.preventDefault()
      edit()
      return
    }
    if (e.code === 'KeyL') {
      e.preventDefault()
      locateTrack()
      return
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      const active = document.activeElement
      const blockId = active instanceof HTMLElement ? active.dataset.deckBlockId : undefined
      const match = blockId ? rows.value.find((r) => r.block.id === blockId) : undefined
      if (match) {
        e.preventDefault()
        remove(match.block)
        return
      }
    }
  }
  if (!['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', '[', ']', 'Home', 'End'].includes(e.key))
    return
  e.preventDefault()
  const buttons = Array.from(el.querySelectorAll('button:enabled')).filter(
    (b) => b instanceof HTMLButtonElement
  )
  const count = buttons.length
  if (!count) return
  const i = buttons.findIndex((b) => b === document.activeElement)
  const isPage = e.key === 'PageUp' || e.key === 'PageDown'
  const backward = e.key === 'ArrowUp' || e.key === 'PageUp' || e.key === '['
  const step = isPage ? 4 : 1
  const index =
    e.key === 'Home'
      ? 0
      : e.key === 'End'
        ? count - 1
        : isPage
          ? Math.max(0, Math.min(count - 1, (i < 0 ? 0 : i) + (backward ? -step : step)))
          : (i + (backward ? -1 : 1) + count) % count
  buttons[index].focus()
}
function edit(block?: StudioTrackBlock) {
  panel.value?.hidePopover()
  studio.openStudioFxBlock(track.value.id, block?.id ?? '')
  if (block) studio.trackFx.state.value?.locate(block)
}
const trackAutomation = ['filter', 'noise', 'pitch'] as const
const automationLabel = (effect: (typeof trackAutomation)[number]) =>
  effect === 'filter'
    ? t('mixtape.studio.deckFilter')
    : effect === 'noise'
      ? t('mixtape.studio.fullSongNoise')
      : name(effect)
function wholeTrack(effect: (typeof trackAutomation)[number]) {
  return rows.value.find(
    ({ block, start, end }) =>
      block.effect === effect &&
      Math.abs(start - item.startSec) < 0.001 &&
      end >= item.startSec + mix.resolveTrackDurationSeconds(track.value) - 0.001
  )?.block
}
function automate(effect: (typeof trackAutomation)[number]) {
  if (disabled.value) return
  const block = wholeTrack(effect)
  panel.value?.hidePopover()
  studio.openStudioFxBlock(track.value.id, block?.id ?? '')
  if (block) return
  const controls = studio.trackFx.state.value?.controls
  // A new lane is neutral until its first edit. Pitch starts at unity wet, zero semitones.
  const neutral = effect === 'pitch' ? { amount: 1, pitch: 0 } : { amount: 0 }
  controls?.insertBlock?.(effect, {
    start: 0,
    end: 1,
    curve: [
      { at: 0, ...neutral },
      { at: 1, ...neutral }
    ]
  })
}
function remove(block?: StudioTrackBlock) {
  if (disabled.value) return
  const before = track.value.studioTrackBlocks ?? []
  const after = block ? before.filter((b) => b.id !== block.id) : []
  if (after.length === before.length) return
  panel.value?.focus({ preventScroll: true })
  void studio.trackFx.save(track.value.id, before, after, mix.mixtapePlaylistId.value)
}
function transition(pair: (typeof pairs.value)[number]) {
  panel.value?.hidePopover()
  studio.selectStudioTransition(pair.row, track.value.id)
  studio.selectStudioCategory('effects')
  studio.transitionEffects.value?.select(pair.effect)
}
watch(
  () => track.value.id,
  () => panel.value?.hidePopover()
)
</script>
<template>
  <BubbleBoxTrigger
    tag="button"
    class="deck-menu"
    data-deck-fx
    type="button"
    :aria-expanded="opened"
    :title="t('mixtape.studio.fxDeckMenu', { label })"
    :aria-label="t('mixtape.studio.fxDeckMenu', { label })"
    :popovertarget="'deck-fx-' + item.laneIndex"
    @click.prevent="toggle"
  >
    <span class="long">{{ label }}</span>
    <span class="short">{{
      t('mixtape.studio.shortDeck', { letter: String.fromCharCode(65 + item.laneIndex) })
    }}</span>
    <em v-if="activeFxCount" class="deck-fx-count">{{ activeFxCount }}</em>
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
      <path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" />
    </svg>
  </BubbleBoxTrigger>
  <div
    :id="'deck-fx-' + item.laneIndex"
    ref="panel"
    tabindex="-1"
    popover="auto"
    class="deck-effects"
    @toggle="opened = !!panel?.matches(':popover-open')"
    @keydown.stop="key"
  >
    <BubbleBoxTrigger
      tag="strong"
      class="deck-track-title"
      :title="mix.resolveTrackTitle(track)"
      only-when-overflow
      @click="locateTrack"
      >{{ track.mixOrder }} · {{ mix.resolveTrackTitle(track) }}</BubbleBoxTrigger
    >
    <button type="button" data-deck-edit :disabled="disabled" @click="edit()">
      <span>＋ {{ t('mixtape.studio.fxOpenDeck') }}</span>
      <kbd class="deck-kbd" aria-hidden="true">E</kbd>
    </button>
    <small>{{ t('mixtape.studio.fullSongAutomation') }}</small>
    <div class="full-lanes">
      <BubbleBoxTrigger
        v-for="(effect, idx) in trackAutomation"
        :key="effect"
        tag="button"
        type="button"
        wrapper-tag="span"
        wrapper-style="flex:1"
        :data-track-automation="effect"
        :title="t('mixtape.studio.fullSongHint', { name: automationLabel(effect) })"
        :shortcut="String(idx + 1)"
        :disabled="disabled"
        :class="{ present: !!wholeTrack(effect) }"
        @click="automate(effect)"
      >
        {{ automationLabel(effect) }}
      </BubbleBoxTrigger>
    </div>
    <template v-if="rows.length">
      <small>{{ t('mixtape.studio.fxTrackTag') }} · {{ rows.length }}</small>
      <div
        v-for="r in rows"
        :key="r.block.id"
        class="row"
        :class="{ current: mix.playheadSec.value >= r.start && mix.playheadSec.value < r.end }"
      >
        <BubbleBoxTrigger
          tag="button"
          type="button"
          wrapper-tag="span"
          wrapper-style="flex:1"
          :data-deck-block="r.block.effect"
          :data-deck-block-id="r.block.id"
          :title="t('mixtape.studio.fxDeckGo', { name: r.name, time: r.time })"
          :disabled="disabled"
          @click="edit(r.block)"
        >
          <time>{{ r.time }}</time
          ><span>{{ r.name }}</span>
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          tag="button"
          type="button"
          wrapper-tag="span"
          class="remove"
          :data-deck-remove="r.block.effect"
          :title="t('mixtape.studio.fxDeckRemove', { name: r.name, time: r.time })"
          :aria-label="t('mixtape.studio.fxDeckRemove', { name: r.name, time: r.time })"
          :disabled="disabled"
          @click="remove(r.block)"
          >×</BubbleBoxTrigger
        >
      </div>
      <button type="button" :disabled="disabled" data-deck-clear @click="remove()">
        {{ t('mixtape.studio.fxClearTrack') }}
      </button>
    </template>
    <small>VST3 · {{ track.studioVst?.length ?? 0 }}</small>
    <button type="button" data-deck-vst :disabled="disabled" @click="openVst()">
      <span>＋ {{ t('mixtape.studio.vstRack') }}</span>
      <kbd class="deck-kbd" aria-hidden="true">V</kbd>
    </button>
    <div
      v-for="r in inserts"
      :key="r.key"
      class="row"
      :class="{
        current:
          !r.bypass &&
          r.span &&
          mix.playheadSec.value >= r.span.start &&
          mix.playheadSec.value < r.span.end
      }"
    >
      <BubbleBoxTrigger
        tag="button"
        type="button"
        wrapper-tag="span"
        wrapper-style="flex:1;min-width:0"
        :data-deck-insert="r.id"
        :title="t('mixtape.studio.fxDeckGo', { name: r.name, time: r.time })"
        :disabled="disabled"
        @click="openVst(r)"
      >
        <time>{{ r.time }}</time
        ><span>{{ r.name }}</span>
      </BubbleBoxTrigger>
    </div>
    <template v-if="pairs.length">
      <small>{{ t('mixtape.studio.fxPairTag') }} · {{ pairs.length }}</small>
      <BubbleBoxTrigger
        v-for="p in pairs"
        :key="p.title + p.time + p.effect"
        tag="button"
        wrapper-tag="div"
        :title="name(p.effect) + ' → ' + p.title"
        type="button"
        :disabled="disabled"
        :data-deck-pair="p.effect"
        @click="transition(p)"
      >
        <time>{{ p.time }}</time
        ><span>{{ name(p.effect) }} → {{ p.title }}</span>
      </BubbleBoxTrigger>
    </template>
  </div>
</template>
<style scoped>
.short {
  display: none;
}
@container (max-width:72px) {
  .short {
    display: block;
  }
  .long {
    display: none;
  }
}
.deck-menu {
  container-type: inline-size;
  display: flex;
  align-items: center;
  gap: 2px;
  flex: 1;
  min-width: 0;
  background: none;
  border: none;
  color: inherit;
  text-align: left;
  cursor: pointer;
  font: inherit;
  font-weight: 600;
  padding: 0;
}
.deck-menu svg {
  flex: none;
}
.deck-fx-count {
  flex: none;
  min-width: 14px;
  height: 14px;
  padding: 0 3px;
  border-radius: 7px;
  background: color-mix(in srgb, var(--studio-sample) 22%, var(--bg-elev));
  color: var(--studio-sample);
  font-style: normal;
  font-size: 9px;
  line-height: 14px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.deck-track-title {
  cursor: pointer;
}
.deck-track-title:hover {
  color: var(--studio-sample);
}
.deck-menu:hover,
.deck-menu[aria-expanded='true'] {
  color: var(--studio-sample);
}
.deck-effects {
  position: fixed;
  inset: auto;
  margin: 0;
  width: min(290px, 94vw);
  max-height: min(50vh, 360px);
  overflow: auto;
  padding: 5px;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--text);
  border-radius: 4px;
  font: inherit;
  font-size: 12px;
}
.deck-effects strong,
.deck-effects small {
  display: block;
  padding: 4px 6px;
}
.deck-effects small {
  color: var(--text-secondary);
  border-top: 1px solid var(--border);
  margin-top: 4px;
}
.deck-effects button {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-width: 0;
  height: 25px;
  padding: 0 6px;
  border: 0;
  border-radius: 2px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
button span,
strong {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.deck-effects button:enabled:hover,
.row.current {
  background: color-mix(in srgb, var(--studio-sample) 13%, var(--bg));
}
.deck-effects button:disabled {
  opacity: 0.55;
  cursor: default;
}
button:focus-visible {
  outline: 1px solid var(--studio-sample);
  outline-offset: -1px;
}
.row {
  display: flex;
  align-items: center;
}
time {
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
  font-size: 11px;
  white-space: nowrap;
}
.full-lanes {
  display: flex;
  gap: 4px;
}
.deck-effects .full-lanes button {
  justify-content: center;
  border: 1px solid var(--border);
}
.deck-effects .full-lanes button.present {
  color: var(--studio-sample);
  border-color: currentColor;
}
.deck-effects .remove {
  width: 24px;
  justify-content: center;
  font-size: 16px;
}
.deck-kbd {
  margin-left: auto;
  font: inherit;
  font-size: 10px;
  color: var(--text-secondary);
  opacity: 0.75;
}
</style>
