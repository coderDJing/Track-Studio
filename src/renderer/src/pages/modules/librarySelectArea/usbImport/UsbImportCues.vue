<script setup lang="ts">
import { computed, ref } from 'vue'
import type { UsbImportBank, UsbImportPreview } from '@shared/usbImport'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import { tr } from './usbImportOptions'

const props = defineProps<{
  sources: UsbImportPreview['audio']
  bank?: UsbImportBank
  autoLoad: boolean
  busy: boolean
}>()
const emit = defineEmits<{
  updateBank: [value: UsbImportBank | undefined]
  updateAutoLoad: [value: boolean]
}>()
const letters = 'ABCDEFGH'
const selected = ref(0)
const current = computed(() => props.bank?.slots.find((item) => item.slot === selected.value))
const selectedFile = ref('')
const tracks = computed(() =>
  props.sources.flatMap(({ filePath, hotCueSlots }, index) =>
    filePath && hotCueSlots?.length
      ? [{ filePath, hotCueSlots, label: index + 1 + ' · ' + filePath.split(/[\\/]/).pop() }]
      : []
  )
)
const track = computed(
  () =>
    tracks.value.find((t) => sameRendererFilePath(t.filePath, selectedFile.value)) ??
    tracks.value[0]
)
const pads = computed(() =>
  [...letters].map((label, slot) => {
    const entry = props.bank?.slots.find((s) => s.slot === slot)
    const song = entry && tracks.value.find((t) => sameRendererFilePath(t.filePath, entry.filePath))
    const hot = entry ? letters[entry.hotCueSlot] : ''
    return {
      slot,
      label,
      assigned: !!entry,
      short: entry ? (song?.label ?? entry.filePath) + ' · ' + hot : tr('vacant'),
      full: entry ? entry.filePath + ' · Hot Cue ' + hot : tr('vacant')
    }
  })
)
function select(slot: number) {
  selected.value = slot
  selectedFile.value = current.value?.filePath ?? selectedFile.value
}
function toggle() {
  selected.value = 0
  selectedFile.value = ''
  emit('updateBank', props.bank ? undefined : { name: '', slots: [] })
}
function rename(event: Event) {
  if (props.bank)
    emit('updateBank', { ...props.bank, name: (event.target as HTMLInputElement).value })
}
function assign(hotCueSlot?: number) {
  if (!props.bank) return
  const slots = props.bank.slots.filter((s) => s.slot !== selected.value)
  if (hotCueSlot !== undefined && track.value) {
    slots.push({ slot: selected.value, filePath: track.value.filePath, hotCueSlot })
    slots.sort((a, b) => a.slot - b.slot)
  }
  emit('updateBank', { ...props.bank, slots })
}
</script>

<template>
  <div class="cue-options">
    <div class="switches">
      <label>
        <input
          type="checkbox"
          :checked="autoLoad"
          :aria-label="tr('autoLoad')"
          :disabled="busy"
          @change="emit('updateAutoLoad', ($event.target as HTMLInputElement).checked)"
        />
        {{ tr('autoLoad') }}
      </label>
      <BubbleBoxTrigger :title="tracks.length || bank ? tr('bankHelp') : tr('noCues')">
        <label>
          <input
            type="checkbox"
            :checked="!!bank"
            :aria-label="tr('createBank')"
            :disabled="busy || (!tracks.length && !bank)"
            @change="toggle"
          />
          {{ tr('createBank') }}
        </label>
      </BubbleBoxTrigger>
    </div>
    <div v-if="bank" class="bank">
      <label class="field"
        >{{ tr('bankName') }}
        <BubbleBoxTrigger :title="bank.name || tr('bankHelp')">
          <input
            type="text"
            :aria-label="tr('bankName')"
            :value="bank.name"
            :maxlength="128"
            :disabled="busy"
            :placeholder="tr('bankHint')"
            @input="rename"
          />
        </BubbleBoxTrigger>
      </label>
      <div class="field">
        <span>{{ tr('destination') }}</span>
        <div class="pads" role="group" :aria-label="tr('destination')">
          <BubbleBoxTrigger v-for="pad in pads" :key="pad.slot" :title="pad.full">
            <button
              :aria-pressed="selected === pad.slot"
              :disabled="busy"
              :class="{ assigned: pad.assigned }"
              :aria-label="tr('bankPad', { slot: pad.label })"
              @click="select(pad.slot)"
            >
              {{ pad.label }}
            </button>
          </BubbleBoxTrigger>
        </div>
      </div>
      <div class="mapping">
        <BubbleBoxTrigger :title="pads[selected].full" class="mapping-text">
          {{ letters[selected] }} ← {{ pads[selected].short }}
        </BubbleBoxTrigger>
        <button v-if="current" :disabled="busy" @click="assign()">{{ tr('clearPad') }}</button>
      </div>
      <label class="field"
        >{{ tr('sourceTrack') }}
        <BubbleBoxTrigger :title="track?.filePath || tr('noCues')">
          <select
            :disabled="busy || !track"
            :aria-label="tr('sourceTrack')"
            :value="track?.filePath"
            @change="selectedFile = ($event.target as HTMLSelectElement).value"
          >
            <option v-for="song in tracks" :key="song.filePath" :value="song.filePath">
              {{ song.label }}
            </option>
          </select>
        </BubbleBoxTrigger>
      </label>
      <div class="field">
        <span>{{ tr('assignCue') }}</span>
        <div class="pads" role="group" :aria-label="tr('assignCue')">
          <button
            v-for="hot in track?.hotCueSlots"
            :key="hot"
            :disabled="busy"
            :aria-pressed="current?.filePath === track?.filePath && current?.hotCueSlot === hot"
            :aria-label="'Hot Cue ' + letters[hot]"
            @click="assign(hot)"
          >
            {{ letters[hot] }}
          </button>
        </div>
      </div>
      <div>{{ tr('bankHelp') }}</div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.cue-options {
  color: var(--text-weak);
  font-size: 12px;
}
.switches,
.switches label,
.mapping {
  display: flex;
  align-items: center;
  gap: 6px;
}
.switches {
  flex-wrap: wrap;
  gap: 6px 18px;
  color: var(--text);
}
input[type='checkbox'] {
  margin: 0;
  accent-color: var(--accent);
}
.bank {
  display: grid;
  gap: 7px;
  margin-top: 8px;
  padding: 10px;
  background: var(--bg-elev);
  border: 1px solid var(--border-strong);
  border-radius: 4px;
  grid-template-columns: minmax(0, 1fr);
}
.field {
  display: grid;
  grid-template-columns: 94px minmax(0, 1fr);
  gap: 8px;
  align-items: center;
}
.pads {
  display: grid;
  grid-template-columns: repeat(8, minmax(0, 1fr));
  gap: 4px;
}
.mapping {
  justify-content: space-between;
  min-height: 26px;
  margin-left: 102px;
}
.mapping-text {
  flex: 1;
  text-overflow: ellipsis;
  overflow: hidden;
  white-space: nowrap;
}
button,
select,
input[type='text'] {
  width: 100%;
  min-width: 0;
  height: 26px;
  box-sizing: border-box;
  color: var(--text);
  font: inherit;
  background: var(--bg);
  border: 1px solid var(--border-strong);
  border-radius: 3px;
  padding: 2px 4px;
}
.mapping button {
  width: auto;
}
button:enabled,
select:enabled {
  cursor: pointer;
}
button.assigned {
  box-shadow: inset 0 -2px var(--accent);
}
button:enabled:hover,
button[aria-pressed='true'] {
  border-color: var(--accent);
}
button[aria-pressed='true'] {
  background: color-mix(in srgb, var(--accent) 15%, var(--bg-elev));
  color: var(--accent-text);
}
:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}
@media (max-width: 510px) {
  .field {
    grid-template-columns: minmax(0, 1fr);
    gap: 3px;
  }
  .mapping {
    margin-left: 0;
  }
}
</style>
