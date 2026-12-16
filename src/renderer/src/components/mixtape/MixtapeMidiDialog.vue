<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  midiActions,
  continuousMidiAction,
  laneMidiTarget,
  knobModes,
  type KnobMode,
  type MidiAction
} from '@renderer/composables/mixtape/mixtapeMidi'
import type { useMixtapeMidi } from '@renderer/composables/mixtape/useMixtapeMidi'
import BaseSelect, { type SelectOption } from '../BaseSelect.vue'
import bubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import singleCheckbox from '../singleCheckbox.vue'

const props = defineProps<{ midi: ReturnType<typeof useMixtapeMidi>; lanes: number }>()
const { ports, device, bindings, learning, status, connected } = props.midi
const { t } = useI18n()
const dialog = ref<HTMLDialogElement>()
const section = ref<'transport' | 'lanes'>('transport')
const laneIndex = ref(0)
const filterQuery = ref('')
const onlyMapped = ref(false)
const baseRows = computed(() =>
  midiActions(props.lanes).filter((a) => {
    const target = laneMidiTarget(a)
    return section.value === 'lanes'
      ? target?.lane === Math.min(laneIndex.value, props.lanes - 1)
      : !target
  })
)
const rows = computed(() => {
  const q = filterQuery.value.trim().toLowerCase()
  return baseRows.value.filter((a) => {
    const bound = bindings.value[a]
    if (onlyMapped.value && !bound) return false
    if (!q) return true
    const text = `${label(a)} ${assignment(a)} ${bound?.control ?? ''}`.toLowerCase()
    return text.includes(q)
  })
})
const boundCounts = computed(() => {
  let transport = 0
  let lanes = 0
  for (const action of midiActions(props.lanes)) {
    if (!bindings.value[action]) continue
    if (laneMidiTarget(action)) lanes++
    else transport++
  }
  return { transport, lanes, total: transport + lanes }
})
watch(
  () => boundCounts.value.total,
  (total) => {
    if (!total) onlyMapped.value = false
  }
)
function label(action: MidiAction) {
  const target = laneMidiTarget(action)
  if (target) {
    if (target.control === 'solo' || target.control === 'mute')
      return t('mixtape.midi.' + target.control, { lane: target.lane + 1 })
    return t('mixtape.laneEq.band', { name: t('mixtape.laneNames.' + target.control) })
  }
  const known: Record<string, string> = {
    previous: 'mixtape.previousTransition',
    next: 'mixtape.nextTransition',
    volume: 'player.volumeControl',
    zoomIn: 'mixtape.zoomIn',
    zoomOut: 'mixtape.zoomOut'
  }
  return t(known[action] || 'mixtape.midi.' + action)
}
function assignment(action: MidiAction) {
  const c = bindings.value[action]?.control
  if (!c) return t('mixtape.midi.learn')
  const [kind, ch, num] = c.split(':')
  return t('mixtape.midi.assignment', { kind, num: num ?? '', ch })
}
function selectLane(value: string | number | boolean | null | undefined) {
  laneIndex.value = Number(value ?? 0)
  learning.value = undefined
}
const deviceOptions = computed<SelectOption[]>(() => [
  { value: '', label: t('mixtape.midi.off') },
  ...(device.value.id && !connected.value
    ? [{ value: device.value.id, label: t('mixtape.midi.offline', { name: device.value.name }) }]
    : []),
  ...ports.value.map((p) => ({ value: p.id, label: p.name }))
])
const laneOptions = computed<SelectOption[]>(() =>
  Array.from({ length: props.lanes }, (_, idx) => ({
    value: idx,
    label: t('mixtape.laneEq.lane', { lane: idx + 1 })
  }))
)
const knobModeOptions = computed<SelectOption[]>(() =>
  knobModes.map((m) => ({ value: m, label: t('mixtape.midi.' + m) }))
)
function changeSection(next: 'transport' | 'lanes') {
  section.value = next
  learning.value = undefined
}
function onSectionWheel(event: WheelEvent) {
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  changeSection(delta > 0 ? 'lanes' : 'transport')
}
function onLaneWheel(event: WheelEvent) {
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta || props.lanes < 2) return
  const cur = Math.min(laneIndex.value, props.lanes - 1)
  const next = Math.max(0, Math.min(props.lanes - 1, cur + (delta > 0 ? 1 : -1)))
  if (next !== cur) selectLane(next)
}
function onKnobModeWheel(action: MidiAction, event: WheelEvent) {
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const currentMode = (bindings.value[action]?.mode ?? 'absolute') as KnobMode
  const idx = knobModes.indexOf(currentMode)
  if (idx < 0) return
  const next = knobModes[Math.max(0, Math.min(knobModes.length - 1, idx + (delta > 0 ? 1 : -1)))]
  if (next && next !== currentMode) props.midi.knobOptions(action, { mode: next })
}
const rowsContainer = ref<HTMLElement>()
const searchInputRef = ref<HTMLInputElement>()
function onDeviceWheel(event: WheelEvent) {
  if (learning.value !== undefined || deviceOptions.value.length < 2) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const curIdx = deviceOptions.value.findIndex((opt) => String(opt.value) === device.value.id)
  const next =
    deviceOptions.value[
      Math.max(
        0,
        Math.min(deviceOptions.value.length - 1, (curIdx < 0 ? 0 : curIdx) + (delta > 0 ? 1 : -1))
      )
    ]
  if (next && String(next.value) !== device.value.id) {
    props.midi.select(String(next.value))
  }
}
function focusBindRowAt(targetIndex: number) {
  const buttons = [
    ...(rowsContainer.value?.querySelectorAll<HTMLButtonElement>('button.bind:enabled') ?? [])
  ]
  if (!buttons.length) return
  const clamped = Math.max(0, Math.min(buttons.length - 1, targetIndex))
  buttons[clamped]?.focus({ preventScroll: true })
  buttons[clamped]?.scrollIntoView({ block: 'nearest' })
}
function onRowsKeydown(event: KeyboardEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey) return
  const active = document.activeElement
  if (active instanceof HTMLButtonElement && active.classList.contains('bind')) {
    const action = active.dataset.action as MidiAction | undefined
    if (event.key === 'Delete' || event.key === 'Backspace') {
      if (action && bindings.value[action]) {
        event.preventDefault()
        props.midi.saveBinding(action)
      }
      return
    }
    if (
      !event.shiftKey &&
      !event.repeat &&
      action &&
      continuousMidiAction(action) &&
      bindings.value[action]
    ) {
      if (event.code === 'KeyI') {
        event.preventDefault()
        props.midi.knobOptions(action, { invert: !bindings.value[action]?.invert })
        return
      }
      if (event.code === 'KeyK' && bindings.value[action]?.control.startsWith('CC:')) {
        event.preventDefault()
        const curMode = (bindings.value[action]?.mode ?? 'absolute') as KnobMode
        const nextMode = knobModes[(knobModes.indexOf(curMode) + 1) % knobModes.length]
        if (nextMode) props.midi.knobOptions(action, { mode: nextMode })
        return
      }
    }
  }
  if (!['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End'].includes(event.key)) return
  const buttons = [
    ...(rowsContainer.value?.querySelectorAll<HTMLButtonElement>('button.bind:enabled') ?? [])
  ]
  if (!buttons.length) return
  const idx = buttons.indexOf(active as HTMLButtonElement)
  event.preventDefault()
  if (event.key === 'Home') focusBindRowAt(0)
  else if (event.key === 'End') focusBindRowAt(buttons.length - 1)
  else {
    const step =
      event.key === 'PageDown'
        ? 5
        : event.key === 'PageUp'
          ? -5
          : event.key === 'ArrowDown'
            ? 1
            : -1
    focusBindRowAt((idx < 0 ? 0 : idx) + step)
  }
}
function handleDialogEscape(event?: Event) {
  if (learning.value !== undefined) {
    event?.preventDefault()
    learning.value = undefined
    return
  }
  if (filterQuery.value) {
    event?.preventDefault()
    filterQuery.value = ''
    return
  }
  event?.preventDefault()
  props.midi.close()
}
function onDialogKeydown(event: KeyboardEvent) {
  event.stopPropagation()
  if (event.key === 'Escape') {
    handleDialogEscape(event)
    return
  }
  if (event.isComposing || event.repeat) return
  if (
    (event.ctrlKey || event.metaKey) &&
    !event.altKey &&
    !event.shiftKey &&
    event.code === 'KeyF' &&
    device.value.id
  ) {
    event.preventDefault()
    searchInputRef.value?.focus({ preventScroll: true })
    searchInputRef.value?.select()
    return
  }
  if (
    event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    device.value.id &&
    (event.code === 'BracketLeft' ||
      event.code === 'BracketRight' ||
      event.key === '[' ||
      event.key === ']')
  ) {
    event.preventDefault()
    changeSection(event.code === 'BracketRight' || event.key === ']' ? 'lanes' : 'transport')
    return
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return
  const target = event.target as HTMLElement | null
  if (target?.closest('input, select, textarea, [role="combobox"]')) return
  if (!device.value.id) return
  if (!event.shiftKey && event.key === '/') {
    event.preventDefault()
    searchInputRef.value?.focus({ preventScroll: true })
    searchInputRef.value?.select()
    return
  }
  if (event.key === '1') {
    event.preventDefault()
    changeSection('transport')
  } else if (event.key === '2') {
    event.preventDefault()
    changeSection('lanes')
  } else if (event.code === 'KeyM' && boundCounts.value.total > 0) {
    event.preventDefault()
    onlyMapped.value = !onlyMapped.value
  } else if (
    section.value === 'lanes' &&
    props.lanes > 1 &&
    (event.code === 'BracketLeft' ||
      event.code === 'BracketRight' ||
      event.key === '[' ||
      event.key === ']')
  ) {
    event.preventDefault()
    const step = event.code === 'BracketRight' || event.key === ']' ? 1 : -1
    const cur = Math.min(laneIndex.value, props.lanes - 1)
    const next = Math.max(0, Math.min(props.lanes - 1, cur + step))
    if (next !== cur) selectLane(next)
  }
}
const importInput = ref<HTMLInputElement>()
const importStatus = ref('')
function exportMappingsJson() {
  if (!device.value.id || !boundCounts.value.total) return
  const payload = JSON.stringify(
    { version: 1, device: device.value.name, bindings: bindings.value },
    null,
    2
  )
  const blob = new Blob([payload], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `frkb-midi-${(device.value.name || 'mapping').replace(/[^a-zA-Z0-9_-]+/g, '_')}.json`
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}
async function handleImportMappings(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    const parsed = JSON.parse(await file.text()) as unknown
    const count = props.midi.importBindings(parsed)
    importStatus.value =
      count > 0 ? t('mixtape.midi.importSuccess', { count }) : t('mixtape.midi.importEmpty')
  } catch {
    importStatus.value = t('mixtape.midi.importFailed')
  }
}
onMounted(() => dialog.value?.showModal())
</script>
<template>
  <dialog
    ref="dialog"
    class="midi-panel"
    :aria-label="t('mixtape.midi.title')"
    aria-modal="true"
    @cancel.prevent="handleDialogEscape($event)"
    @keydown="onDialogKeydown"
  >
    <header>
      <h2>{{ t('mixtape.midi.title') }}</h2>
      <bubbleBoxTrigger
        tag="button"
        class="close"
        type="button"
        :aria-label="t('common.close')"
        :title="t('common.close')"
        @click="midi.close()"
        >×</bubbleBoxTrigger
      >
    </header>
    <div class="source" @wheel.prevent="onDeviceWheel">
      <label for="mixtape-midi-input">{{ t('mixtape.midi.device') }}</label>
      <BaseSelect
        id="mixtape-midi-input"
        class="source-select"
        :model-value="device.id"
        :options="deviceOptions"
        :aria-label="t('mixtape.midi.device')"
        width="100%"
        @change="midi.select(String($event ?? ''))"
      />
    </div>
    <div v-if="status === 'denied' || status === 'failed'" class="notice" role="status">
      {{ t('mixtape.midi.' + status) }}
      <button type="button" @click="midi.connect()">{{ t('mixtape.midi.retry') }}</button>
    </div>
    <p v-else-if="!connected" class="notice" role="status">
      {{
        t(
          'mixtape.midi.' +
            (status === 'connecting' ? 'connecting' : ports.length ? 'select' : 'empty')
        )
      }}
    </p>
    <template v-if="device.id">
      <nav :aria-label="t('mixtape.midi.title')" @wheel.prevent="onSectionWheel">
        <button
          v-for="s in ['transport', 'lanes'] as const"
          :key="s"
          type="button"
          :aria-pressed="section === s"
          @click="changeSection(s)"
        >
          {{ t('mixtape.midi.' + s) }}
          <span v-if="boundCounts[s] > 0" class="tab-count">{{ boundCounts[s] }}</span>
        </button>
        <input
          ref="importInput"
          type="file"
          accept=".json,application/json"
          hidden
          @change="handleImportMappings"
        />
        <bubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          class="clear-all"
          data-midi-import
          :title="t('mixtape.midi.importHint')"
          @click="importInput?.click()"
          >{{ t('mixtape.midi.import') }}</bubbleBoxTrigger
        >
        <bubbleBoxTrigger
          v-if="boundCounts.total > 0"
          tag="button"
          wrapper-tag="span"
          type="button"
          class="clear-all"
          data-midi-export
          :title="t('mixtape.midi.exportHint')"
          @click="exportMappingsJson"
          >{{ t('mixtape.midi.export') }}</bubbleBoxTrigger
        >
        <bubbleBoxTrigger
          v-if="boundCounts.total > 0"
          tag="button"
          wrapper-tag="span"
          type="button"
          class="clear-all"
          :title="t('mixtape.midi.clearAllHint')"
          :aria-label="t('mixtape.midi.clearAll')"
          @click="midi.clearAllBindings()"
          >{{ t('mixtape.midi.clearAll') }}</bubbleBoxTrigger
        >
      </nav>
      <p v-if="importStatus" class="notice" role="status">{{ importStatus }}</p>
      <div v-if="section === 'lanes'" class="source lanes" @wheel.prevent="onLaneWheel">
        <label for="midi-lane">{{ t('mixtape.midi.lanes') }}</label>
        <BaseSelect
          id="midi-lane"
          class="source-select"
          :model-value="Math.min(laneIndex, lanes - 1)"
          :options="laneOptions"
          :aria-label="t('mixtape.midi.lanes')"
          width="100%"
          @change="selectLane($event)"
        />
      </div>
      <div class="midi-filter">
        <input
          ref="searchInputRef"
          v-model="filterQuery"
          type="search"
          class="midi-filter__input"
          data-midi-search
          :placeholder="t('mixtape.midi.searchPlaceholder')"
          :aria-label="t('mixtape.midi.searchPlaceholder')"
          @keydown.enter.prevent="($event.currentTarget as HTMLInputElement)?.blur()"
          @keydown.down.prevent="focusBindRowAt(0)"
        />
        <button
          v-if="boundCounts.total > 0"
          type="button"
          class="midi-filter__chip"
          :aria-pressed="onlyMapped"
          data-midi-only-mapped
          @click="onlyMapped = !onlyMapped"
          @wheel.prevent="onlyMapped = !onlyMapped"
        >
          {{ t('mixtape.midi.onlyMapped', { count: boundCounts[section] }) }}
        </button>
      </div>
      <div ref="rowsContainer" class="rows" @keydown="onRowsKeydown">
        <p v-if="!rows.length" class="notice midi-filter__empty">
          {{ t('mixtape.midi.filterEmpty') }}
        </p>
        <div v-for="a in rows" :key="a" class="mapping">
          <span>{{ label(a) }}</span>
          <button
            type="button"
            class="bind"
            :data-action="a"
            :class="{ waiting: learning === a, assigned: bindings[a] }"
            :aria-pressed="learning === a"
            :aria-label="label(a) + ' · ' + assignment(a)"
            :disabled="!connected || status !== 'ready'"
            @click="learning = learning === a ? undefined : a"
          >
            {{
              learning === a
                ? t(continuousMidiAction(a) ? 'mixtape.midi.turn' : 'mixtape.midi.press')
                : assignment(a)
            }}
          </button>
          <bubbleBoxTrigger
            v-if="bindings[a]"
            tag="button"
            type="button"
            class="clear"
            :aria-label="t('mixtape.midi.clear', { name: label(a) })"
            :title="t('mixtape.midi.clear', { name: label(a) })"
            @click="midi.saveBinding(a)"
            >×</bubbleBoxTrigger
          >
          <div v-if="continuousMidiAction(a) && bindings[a]" class="knob-settings">
            <div
              v-if="bindings[a]?.control.startsWith('CC:')"
              @wheel.prevent="onKnobModeWheel(a, $event)"
            >
              <BaseSelect
                size="compact"
                width="120px"
                :dropdown-min-width="128"
                :aria-label="t('mixtape.midi.knobMode')"
                :model-value="bindings[a]?.mode ?? 'absolute'"
                :options="knobModeOptions"
                @change="
                  midi.knobOptions(a, {
                    mode: $event as KnobMode
                  })
                "
              />
            </div>
            <singleCheckbox
              size="compact"
              :model-value="!!bindings[a]?.invert"
              @change="midi.knobOptions(a, { invert: $event })"
            >
              {{ t('mixtape.midi.reverse') }}
            </singleCheckbox>
          </div>
        </div>
      </div>
    </template>
  </dialog>
</template>
<style scoped>
.midi-panel {
  width: min(420px, calc(100vw - 40px));
  max-height: min(75vh, 550px);
  padding: 0;
  color: var(--text);
  background: var(--bg);
  border: 1px solid var(--border-strong, var(--border));
  border-radius: 6px;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
  font-size: 13px;
}
.midi-panel::backdrop {
  background: rgba(0, 0, 0, 0.45);
}
header,
.source,
.mapping,
nav {
  display: flex;
  align-items: center;
}
header {
  padding: 10px 14px 10px 16px;
  background: var(--bg-chrome);
  border-bottom: 1px solid var(--border);
}
h2 {
  flex: 1;
  font-size: 15px;
  margin: 0;
}
button {
  font: inherit;
  color: inherit;
  border: 0;
  background: transparent;
  cursor: pointer;
  border-radius: 4px;
}
button:hover:not(:disabled) {
  background: var(--hover);
}
button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.close,
.clear {
  font-size: 19px;
  line-height: 1;
  width: 26px;
  height: 26px;
  color: var(--text-secondary);
}
.source {
  gap: 12px;
  padding: 16px;
}
.source label {
  flex: none;
  color: var(--text-secondary);
}
:deep(.source-select) {
  flex: 1;
  min-width: 0;
}
.notice {
  margin: 0;
  padding: 0 16px 16px;
  color: var(--text-secondary);
  line-height: 1.55;
}
.notice button {
  color: var(--accent);
}
nav {
  gap: 3px;
  margin: 0 16px;
  border-bottom: 1px solid var(--border);
}
nav button {
  padding: 6px 10px;
  color: var(--text-secondary);
  border-radius: 0;
  border-bottom: 2px solid transparent;
}
nav button[aria-pressed='true'] {
  color: var(--text);
  border-color: var(--accent);
}
nav .tab-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 15px;
  height: 15px;
  margin-left: 4px;
  padding: 0 4px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--accent) 16%, transparent);
  color: var(--accent);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
nav > :deep(span:last-child) {
  margin-left: auto;
}
nav :deep(.clear-all) {
  padding: 4px 7px;
  font-size: 11px;
  color: var(--text-secondary);
  border-radius: 3px;
}
nav :deep(.clear-all:hover) {
  color: var(--text);
  background: var(--hover);
}
.rows {
  padding: 3px 16px 10px;
}
.midi-filter {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 16px 4px;
}
.midi-filter__input {
  flex: 1;
  min-width: 0;
  height: 25px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg-elev);
  color: var(--text);
  font: inherit;
  font-size: 12px;
}
.midi-filter__input:focus-visible {
  outline: 1px solid var(--accent);
}
.midi-filter__chip {
  height: 25px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg-elev);
  color: var(--text-secondary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.midi-filter__chip[aria-pressed='true'] {
  color: var(--accent);
  border-color: color-mix(in srgb, var(--accent) 55%, var(--border));
  background: color-mix(in srgb, var(--accent) 12%, var(--bg-elev));
}
.midi-filter__empty {
  padding: 12px 0;
  text-align: center;
}
.mapping {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(90px, auto) 24px;
  gap: 5px;
  min-height: 34px;
}
.mapping + .mapping {
  border-top: 1px solid color-mix(in srgb, var(--border) 58%, transparent);
}
.bind {
  padding: 3px 8px;
  color: var(--text-secondary);
  font-size: 12px;
}
.assigned {
  background: var(--bg);
  font-variant-numeric: tabular-nums;
}
.waiting {
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 12%, transparent);
}
.knob-settings {
  grid-column: 1/-1;
  display: flex;
  gap: 8px;
  justify-content: flex-end;
  align-items: center;
  padding-bottom: 6px;
  font-size: 12px;
  color: var(--text-secondary);
}
.knob-settings :deep(.text) {
  color: inherit;
}
.bind:disabled {
  opacity: 0.55;
  cursor: default;
}
</style>
