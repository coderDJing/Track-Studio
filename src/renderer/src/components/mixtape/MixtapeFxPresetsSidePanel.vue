<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { VST_SLOTS } from '@shared/mixtapeVst'
import type { StudioFxRange, StudioTransitionEffect } from '@shared/mixtapeStudioTransitionFx'
import type { VstRack } from '../../composables/mixtape/studioVstLibrary'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import MixtapeFxPresetCurve from './MixtapeFxPresetCurve.vue'

const props = defineProps<{
  vstTab: boolean
  rack?: VstRack
  pluginBusy?: boolean
  full: boolean
  effect: StudioTransitionEffect
  range: StudioFxRange
  beats: number
  sourceName: string
  sourceInfo: string
  saved: string
  existing: boolean
  busy: boolean
  failedRead: boolean
  failed: boolean
  pinError: boolean
  catalogErrors: readonly StudioTransitionEffect[]
}>()

const name = defineModel<string>('name', { required: true })
const emit = defineEmits<{
  save: []
  clearSaved: []
}>()

const { t } = useI18n()
const tr = (key: string) => t('mixtape.studio.' + key)
const label = (effect: StudioTransitionEffect) => t('mixtape.studio.transitionEffects.' + effect)
const field = ref<HTMLInputElement>()

function focusName() {
  field.value?.focus()
  field.value?.select()
}
defineExpose({ focusName })

function onSlotsWheel(event: WheelEvent) {
  const rack = props.rack
  if (!rack || props.pluginBusy || rack.chain.value.length < 2) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const chain = rack.chain.value
  const currentId = rack.slot.value?.id
  const idx = chain.findIndex((s) => s.id === currentId)
  const next =
    chain[Math.max(0, Math.min(chain.length - 1, (idx < 0 ? 0 : idx) + (delta > 0 ? 1 : -1)))]
  if (next && next.id !== currentId) rack.openSlot(next.id)
}

function onSlotsKeydown(event: KeyboardEvent) {
  if (props.pluginBusy || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
  if (!['ArrowLeft', 'ArrowRight', '[', ']', 'Home', 'End'].includes(event.key)) return
  const host = event.currentTarget as HTMLElement | null
  if (!host) return
  const buttons = [...host.querySelectorAll<HTMLButtonElement>('button[data-plugin-slot]:enabled')]
  if (buttons.length < 2) return
  const idx = buttons.indexOf(document.activeElement as HTMLButtonElement)
  event.preventDefault()
  event.stopPropagation()
  const forward = event.key === 'ArrowRight' || event.key === ']'
  const nextIdx =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? buttons.length - 1
        : ((idx < 0 ? 0 : idx) + (forward ? 1 : -1) + buttons.length) % buttons.length
  buttons[nextIdx]?.focus({ preventScroll: true })
}
</script>

<template>
  <aside v-if="vstTab && rack">
    <strong>{{ tr('vstRack') }}</strong>
    <small>{{
      t('mixtape.studio.vstLibrarySlot', { n: rack.usedSlots.value, max: VST_SLOTS })
    }}</small>
    <div
      class="slots"
      :aria-label="tr('vstChain')"
      role="group"
      @wheel.prevent="onSlotsWheel"
      @keydown="onSlotsKeydown"
    >
      <BubbleBoxTrigger
        v-for="(slot, i) of rack.chain.value"
        :key="slot.id"
        tag="button"
        type="button"
        wrapper-tag="span"
        :data-plugin-slot="i"
        :disabled="pluginBusy"
        :aria-label="i + 1 + ' · ' + slot.name"
        :title="i + 1 + ' · ' + slot.name + (slot.bypass ? ' · ' + tr('vstBypass') : '')"
        :class="{ bypass: slot.bypass }"
        @click="rack.openSlot(slot.id)"
        >{{ i + 1 }}</BubbleBoxTrigger
      >
      <i
        v-for="i of VST_SLOTS - rack.chain.value.length"
        :key="i"
        :class="{ trimmed: i <= rack.trimmedSlots.value.length }"
      />
    </div>
    <span v-if="full || rack.error.value" role="alert">{{
      full ? tr('vstLibraryFull') : rack.error.value
    }}</span>
    <button
      type="button"
      data-plugin-rack
      :disabled="pluginBusy"
      @click="rack.openSlot(rack.slot.value?.id)"
    >
      {{ tr('vstLibraryOpen') }}
    </button>
  </aside>
  <form v-else @submit.prevent="emit('save')">
    <BubbleBoxTrigger
      tag="strong"
      :title="tr('fxLibrarySave') + ' · ' + sourceName + ' · ' + sourceInfo"
      data-preset-source-label
      >{{ sourceName }}</BubbleBoxTrigger
    >
    <small>{{ sourceInfo }}</small>
    <MixtapeFxPresetCurve class="source" :effect="effect" :range="range" :beats="beats" />
    <input
      ref="field"
      v-model="name"
      data-preset-name
      maxlength="48"
      :aria-label="tr('fxPresetName')"
      :placeholder="tr('fxPresetName')"
      @input="emit('clearSaved')"
    />
    <button type="submit" data-preset-save :disabled="!name.trim() || busy || failedRead">
      {{ tr(saved ? 'fxLibraryDone' : existing ? 'fxPresetUpdate' : 'fxPresetSave') }}
    </button>
    <span v-if="failed || pinError || catalogErrors.length" role="alert"
      >{{ tr('fxPresetError') }} {{ catalogErrors.map(label).join(' / ') }}</span
    >
  </form>
</template>

<style scoped>
aside,
form {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  align-self: stretch;
  justify-content: center;
}
input,
button {
  box-sizing: border-box;
  min-width: 0;
  height: 21px;
  font: inherit;
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 2px;
  background: var(--bg-elev);
  padding: 0 5px;
}
button {
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
button:disabled {
  cursor: default;
  opacity: 0.5;
}
button:enabled:hover {
  border-color: var(--studio-amber);
  color: var(--studio-amber);
}
button:focus-visible,
input:focus-visible {
  outline: 1px solid var(--studio-transition);
  outline-offset: -1px;
}
.slots {
  display: grid;
  grid-template-columns: repeat(8, 1fr);
  gap: 2px;
  margin: 3px 0;
  align-items: center;
}
.slots i {
  height: 5px;
  background: var(--border);
}
.slots i.trimmed {
  background: var(--text-weak);
}
.slots button {
  width: 100%;
  height: 17px;
  font-size: 10px;
  padding: 0;
  border: 0;
  border-bottom: 2px solid var(--studio-sample);
}
.slots button.bypass {
  border-color: var(--text-weak);
  color: var(--text-weak);
}
.slots button:hover:enabled {
  border-color: var(--studio-amber);
}
aside [role='alert'] {
  overflow: auto;
  scrollbar-width: thin;
}
strong,
small {
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--text);
  font-size: 11px;
  line-height: 13px;
}
strong {
  font-weight: 500;
}
small {
  color: var(--text-secondary);
  font-size: 10px;
}
form .source {
  height: 32px;
  width: 100%;
}
form button,
[role='alert'] {
  color: var(--studio-amber);
}
@container fx (max-height:185px) {
  form .source {
    height: 22px;
  }
}
@container fx (max-height:155px) {
  aside,
  form {
    gap: 3px;
  }
  form .source {
    height: 16px;
  }
  form input,
  form button {
    height: 18px;
  }
}
@media (max-width: 525px) {
  aside,
  form {
    display: grid;
    align-items: center;
    grid-template-columns: minmax(0, 1fr) auto;
  }
  form .source {
    display: none;
  }
}
</style>
