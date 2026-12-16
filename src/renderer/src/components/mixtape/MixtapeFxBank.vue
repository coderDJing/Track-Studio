<script setup lang="ts">
import { computed, nextTick, ref, watch, watchEffect, inject, onScopeDispose } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  studioFxGroups,
  studioMixerEffects,
  studioTransitionEffects,
  type StudioTransitionEffect,
  type StudioFxRanges
} from '@shared/mixtapeStudioTransitionFx'
import { fxDragKey, useFxDragSource } from '../../composables/mixtape/studioFxDrag'
import type { StudioTransitionFxControls } from '../../composables/mixtape/useStudioTransitionFx'
import type { SampleFxScope } from '../../composables/mixtape/studioSampleFx'
import type { TransitionDirectoryRow } from '../../composables/mixtape/transitionDirectory'
import type { useTransitionAudition } from '../../composables/mixtape/useTransitionAudition'
import type { VstRack } from '../../composables/mixtape/studioVstLibrary'
import MixtapeInlineFxSolo from './MixtapeInlineFxSolo.vue'
import MixtapeFxSolo from './MixtapeFxSolo.vue'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'

const props = defineProps<{
  fx: StudioTransitionFxControls
  row: TransitionDirectoryRow | SampleFxScope
  audition?: ReturnType<typeof useTransitionAudition>
  busy?: boolean
  rack?: VstRack
  plugins: boolean
  favorites: StudioFxRanges
}>()
const emit = defineEmits<{
  browse: [mode: 'bank' | 'vst']
  mixer: []
  favorite: [effect: StudioTransitionEffect]
}>()
const { t } = useI18n()
const name = (effect: StudioTransitionEffect) => t('mixtape.studio.transitionEffects.' + effect)

const drag = useFxDragSource(inject(fxDragKey))
onScopeDispose(drag.cancel)

const selected = computed(() => props.fx.selected)
const category = Object.entries(studioFxGroups).map(([id, items]) => ({ id, items: [...items] }))
const special = ref('')
const lists = computed(() => [
  { id: 'mixer', items: [...studioMixerEffects] },
  { id: 'enabled', items: props.fx.active },
  { id: 'saved', items: studioTransitionEffects.filter((key) => props.favorites[key]) }
])
const bank = computed(() => {
  const custom = lists.value.find((b) => b.id === special.value && b.items.includes(selected.value))
  return custom ?? category.find((b) => b.items.some((item) => item === selected.value))!
})
const filterUid = ref('')
const installed = computed(() => props.rack?.catalog.value.effects ?? [])
watch([() => props.plugins, installed], () => {
  if (!props.plugins || !installed.value.some((e) => e.uid === filterUid.value))
    filterUid.value = ''
})
defineExpose({ bank, filterUid })
const bankList = ref<HTMLElement>()
const pluginList = ref<HTMLElement>()
watch(
  () => bank.value.id,
  (id) => {
    if (id !== special.value) special.value = ''
  }
)
watchEffect(
  () => {
    const el = bankList.value
    const index = bank.value.items.findIndex((item) => item === selected.value)
    const row = el?.children.item(index)
    if (!el || !(row instanceof HTMLElement)) return
    if (row.offsetTop < el.scrollTop) el.scrollTop = row.offsetTop
    else if (row.offsetTop + row.offsetHeight > el.scrollTop + el.clientHeight)
      el.scrollTop = row.offsetTop + row.offsetHeight - el.clientHeight
  },
  { flush: 'post' }
)
function selectBankById(id: string) {
  if (id === 'vst') return emit('browse', 'vst')
  emit('browse', 'bank')
  const custom = lists.value.find((b) => b.id === id)
  const next = custom ?? category.find((b) => b.id === id)
  if (!next?.items.length) return
  special.value = custom?.id ?? ''
  if (id === 'mixer') emit('mixer')
  props.fx.select(
    next.items.find((item) => item === selected.value) ??
      next.items.find((item) => props.fx.active.includes(item)) ??
      next.items[0]
  )
}
function changeBank(event: Event) {
  selectBankById((event.target as HTMLSelectElement).value)
}
function stepBankCategory(dir: 1 | -1) {
  if (props.busy || props.fx.busy) return
  const ids = [
    ...lists.value.filter((entry) => entry.items.length > 0).map((entry) => entry.id),
    ...category.map((entry) => entry.id),
    ...(props.rack ? ['vst'] : [])
  ]
  const currentId = props.plugins ? 'vst' : bank.value.id
  const index = ids.indexOf(currentId)
  if (index < 0) return
  const nextId = ids[index + dir]
  if (nextId) selectBankById(nextId)
}
function wheelBank(event: WheelEvent) {
  if (!event.deltaY) return
  stepBankCategory(event.deltaY > 0 ? 1 : -1)
}
async function onBankKeyDown(event: KeyboardEvent) {
  if (
    props.busy ||
    props.fx.busy ||
    event.defaultPrevented ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey ||
    event.shiftKey
  )
    return
  if (
    event.code === 'BracketLeft' ||
    event.code === 'BracketRight' ||
    event.key === '[' ||
    event.key === ']'
  ) {
    event.preventDefault()
    event.stopPropagation()
    stepBankCategory(event.code === 'BracketRight' || event.key === ']' ? 1 : -1)
    return
  }
  const items = bank.value.items
  if (!items.length) return
  if (
    (event.key === ' ' || event.key === 'Enter') &&
    (event.target as HTMLElement | null)?.classList.contains('name')
  ) {
    event.preventDefault()
    event.stopPropagation()
    props.fx.toggle(selected.value)
    return
  }
  if (/^[1-9]$/.test(event.key) && !event.repeat) {
    const targetEffect = items[Number(event.key) - 1]
    if (targetEffect) {
      event.preventDefault()
      event.stopPropagation()
      if (targetEffect !== selected.value) props.fx.select(targetEffect)
      await nextTick()
      const row = bankList.value?.children.item(Number(event.key) - 1)
      row?.querySelector<HTMLElement>('.name')?.focus({ preventScroll: true })
    }
    return
  }
  if (event.code === 'KeyF' && !event.repeat) {
    event.preventDefault()
    event.stopPropagation()
    emit('favorite', selected.value)
    return
  }
  if (event.code === 'KeyP' && !event.repeat) {
    event.preventDefault()
    event.stopPropagation()
    props.fx.toggle(selected.value)
    return
  }
  const index = items.indexOf(selected.value)
  let nextIndex: number
  if (event.key === 'ArrowDown')
    nextIndex = Math.min(items.length - 1, (index < 0 ? -1 : index) + 1)
  else if (event.key === 'ArrowUp') nextIndex = Math.max(0, (index < 0 ? 1 : index) - 1)
  else if (event.key === 'PageDown')
    nextIndex = Math.min(items.length - 1, (index < 0 ? 0 : index) + 4)
  else if (event.key === 'PageUp') nextIndex = Math.max(0, (index < 0 ? 0 : index) - 4)
  else if (event.key === 'Home') nextIndex = 0
  else if (event.key === 'End') nextIndex = items.length - 1
  else return
  event.preventDefault()
  event.stopPropagation()
  const nextEffect = items[nextIndex]
  if (nextEffect !== selected.value) props.fx.select(nextEffect)
  await nextTick()
  const row = bankList.value?.children.item(nextIndex)
  row?.querySelector<HTMLElement>('.name')?.focus({ preventScroll: true })
}
async function onPluginKeyDown(event: KeyboardEvent) {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey)
    return
  if (
    event.code === 'BracketLeft' ||
    event.code === 'BracketRight' ||
    event.key === '[' ||
    event.key === ']'
  ) {
    event.preventDefault()
    event.stopPropagation()
    stepBankCategory(event.code === 'BracketRight' || event.key === ']' ? 1 : -1)
    return
  }
  const uids = ['', ...installed.value.map((p) => p.uid)]
  if (!uids.length) return
  if (/^[0-9]$/.test(event.key) && !event.repeat) {
    const targetIdx = Number(event.key)
    if (targetIdx < uids.length) {
      event.preventDefault()
      event.stopPropagation()
      filterUid.value = uids[targetIdx]
      await nextTick()
      const row = pluginList.value?.children.item(targetIdx)
      row?.querySelector<HTMLElement>('.name')?.focus({ preventScroll: true })
    }
    return
  }
  const index = Math.max(0, uids.indexOf(filterUid.value))
  let nextIndex: number
  if (event.key === 'ArrowDown') nextIndex = Math.min(uids.length - 1, index + 1)
  else if (event.key === 'ArrowUp') nextIndex = Math.max(0, index - 1)
  else if (event.key === 'PageDown') nextIndex = Math.min(uids.length - 1, index + 4)
  else if (event.key === 'PageUp') nextIndex = Math.max(0, index - 4)
  else if (event.key === 'Home') nextIndex = 0
  else if (event.key === 'End') nextIndex = uids.length - 1
  else return
  event.preventDefault()
  event.stopPropagation()
  filterUid.value = uids[nextIndex]
  await nextTick()
  const row = pluginList.value?.children.item(nextIndex)
  row?.querySelector<HTMLElement>('.name')?.focus({ preventScroll: true })
}
</script>
<template>
  <div class="bank" :class="{ 'track-shape': !audition }">
    <select
      data-fx-bank
      :value="plugins ? 'vst' : bank.id"
      :aria-label="t('mixtape.studio.effectGroup')"
      :disabled="busy || fx.busy"
      @change="changeBank"
      @wheel.prevent="wheelBank"
    >
      <option
        v-for="entry in lists"
        :key="entry.id"
        :value="entry.id"
        :disabled="!entry.items.length"
      >
        {{ t('mixtape.studio.fxBank.' + entry.id) }} ({{ entry.items.length }})
      </option>
      <option v-for="entry in category" :key="entry.id" :value="entry.id">
        {{ t('mixtape.studio.fxBank.' + entry.id)
        }}{{ entry.items.some((item) => fx.active.includes(item)) ? ' •' : '' }}
      </option>
      <option v-if="rack" value="vst">{{ t('mixtape.studio.vstRack') }}</option>
    </select>
    <section
      v-if="plugins && rack"
      ref="pluginList"
      class="bank-list plugins"
      @keydown="onPluginKeyDown"
    >
      <div :class="{ chosen: !filterUid }">
        <button type="button" class="name" :aria-pressed="!filterUid" @click="filterUid = ''">
          {{ t('mixtape.studio.vstLibraryAll') }} ({{ installed.length }})
        </button>
      </div>
      <div v-for="p of installed" :key="p.uid" :class="{ chosen: p.uid === filterUid }">
        <BubbleBoxTrigger
          tag="button"
          type="button"
          class="name"
          :title="p.name + ' · ' + p.vendor"
          :aria-pressed="p.uid === filterUid"
          :data-plugin-filter="p.uid"
          @click="filterUid = p.uid"
          >{{ p.name }}</BubbleBoxTrigger
        >
      </div>
    </section>
    <section v-else ref="bankList" class="bank-list" @keydown="onBankKeyDown">
      <div
        v-for="effect in bank.items"
        :key="effect"
        :data-studio-effect="effect"
        :class="{ chosen: effect === selected }"
      >
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          class="power"
          type="button"
          :aria-pressed="fx.active.includes(effect)"
          :disabled="busy || fx.busy"
          :title="t('mixtape.studio.fxPower', { effect: name(effect) })"
          :aria-label="t('mixtape.studio.fxPower', { effect: name(effect) })"
          @click="fx.toggle(effect)"
          ><i
        /></BubbleBoxTrigger>
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          wrapper-style="flex: 1"
          :title="name(effect)"
          class="name"
          type="button"
          :aria-pressed="effect === selected"
          :disabled="fx.busy || busy"
          @pointerdown="drag.down($event, effect)"
          @pointermove="drag.move"
          @pointerup="drag.end"
          @pointercancel="drag.end"
          @lostpointercapture="drag.end"
          @click="drag.clicked($event) && fx.select(effect)"
          @dblclick.stop="fx.toggle(effect)"
          @contextmenu.prevent="emit('favorite', effect)"
        >
          {{ name(effect) }}
        </BubbleBoxTrigger>
        <MixtapeInlineFxSolo
          v-if="fx.soloTarget"
          :controls="fx"
          :grid="row"
          :effect="effect"
          :disabled="busy"
        />
        <MixtapeFxSolo
          v-else-if="audition"
          :name="name(effect)"
          :active="audition.soloEffect.value === effect"
          :disabled="!fx.active.includes(effect)"
          @hold="'items' in row && audition.holdSolo(row, effect)"
          @release="audition.releaseSolo()"
        />
      </div>
    </section>
  </div>
</template>
<style scoped>
.bank {
  min-width: 0;
}
.bank select {
  box-sizing: border-box;
  padding: 0 4px;
  border: 1px solid var(--border);
  border-radius: 2px;
  height: 20px;
  width: 100%;
  min-width: 0;
  background: var(--bg-elev);
  color: var(--text);
  font: inherit;
}
.bank-list {
  overflow-y: auto;
  max-height: 120px;
  scrollbar-width: thin;
  position: relative;
}
@container fx (max-height:185px) and (min-width:526px) {
  .bank-list {
    max-height: 96px;
  }
}
@container fx (max-height:155px) and (min-width:526px) {
  .track-shape .bank-list {
    max-height: 84px;
  }
}

.bank-list > div {
  display: flex;
  align-items: center;
  gap: 5px;
  height: 20px;
  padding: 0 5px;
  border-left: 2px solid transparent;
}
.bank-list > div.chosen {
  background: var(--bg-elev);
  border-color: var(--studio-amber);
}

button {
  cursor: pointer;
  background: var(--bg-elev);
  border: 1px solid var(--border);
  border-radius: 2px;
  color: var(--text);
  font: inherit;
  padding: 3px 7px;
}
button:disabled {
  opacity: 0.45;
  cursor: default;
}
button:hover:enabled,
button[aria-pressed='true'] {
  color: var(--studio-amber);
}
.bank button {
  border: none;
  background: none;
}
.name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  touch-action: none;
  cursor: grab;
  user-select: none;
  flex: 1;
  text-align: left;
  padding-inline: 2px;
}
.plugins .name {
  cursor: pointer;
  touch-action: auto;
}
.power {
  padding: 5px;
}
.power i {
  display: block;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--text-weak);
}
.power[aria-pressed='true'] i {
  background: var(--studio-sample);
}

@media (max-width: 475px) {
  .bank {
    display: flex;
    flex-wrap: wrap;
  }
}
@container fx (max-height:185px) and (min-width:526px) {
  .bank select {
    height: 17px;
  }
  .bank-list > div {
    height: 16px;
    gap: 2px;
  }
  .bank button {
    padding-block: 0;
    line-height: 16px;
  }
}
@container fx (max-height:155px) and (min-width:526px) {
  .track-shape .bank-list > div {
    height: 14px;
  }
  .track-shape .bank button {
    line-height: 14px;
  }
}
</style>
