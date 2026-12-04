<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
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
import bubbleBoxTrigger from '../bubbleBoxTrigger.vue'

const props = defineProps<{ midi: ReturnType<typeof useMixtapeMidi>; lanes: number }>()
const { ports, device, bindings, learning, status, connected } = props.midi
const { t } = useI18n()
const dialog = ref<HTMLDialogElement>()
const section = ref<'transport' | 'lanes'>('transport')
const laneIndex = ref(0)
const rows = computed(() =>
  midiActions(props.lanes).filter((a) => {
    const target = laneMidiTarget(a)
    return section.value === 'lanes'
      ? target?.lane === Math.min(laneIndex.value, props.lanes - 1)
      : !target
  })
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
function selectLane(event: Event) {
  laneIndex.value = Number((event.target as HTMLSelectElement).value)
  learning.value = undefined
}
function changeSection(next: 'transport' | 'lanes') {
  section.value = next
  learning.value = undefined
}
onMounted(() => dialog.value?.showModal())
</script>
<template>
  <dialog
    ref="dialog"
    class="midi-panel"
    :aria-label="t('mixtape.midi.title')"
    aria-modal="true"
    @cancel.prevent="midi.close()"
    @keydown.stop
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
    <div class="source">
      <label for="mixtape-midi-input">{{ t('mixtape.midi.device') }}</label>
      <select
        id="mixtape-midi-input"
        :value="device.id"
        @change="midi.select(($event.target as HTMLSelectElement).value)"
      >
        <option value="">{{ t('mixtape.midi.off') }}</option>
        <option v-if="device.id && !connected" :value="device.id">
          {{ t('mixtape.midi.offline', { name: device.name }) }}
        </option>
        <option v-for="p in ports" :key="p.id" :value="p.id">{{ p.name }}</option>
      </select>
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
      <nav :aria-label="t('mixtape.midi.title')">
        <button
          v-for="s in ['transport', 'lanes'] as const"
          :key="s"
          type="button"
          :aria-pressed="section === s"
          @click="changeSection(s)"
        >
          {{ t('mixtape.midi.' + s) }}
        </button>
      </nav>
      <div v-if="section === 'lanes'" class="source lanes">
        <label for="midi-lane">{{ t('mixtape.midi.lanes') }}</label>
        <select id="midi-lane" :value="Math.min(laneIndex, lanes - 1)" @change="selectLane">
          <option v-for="n in lanes" :key="n" :value="n - 1">
            {{ t('mixtape.laneEq.lane', { lane: n }) }}
          </option>
        </select>
      </div>
      <div class="rows">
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
            <select
              v-if="bindings[a]?.control.startsWith('CC:')"
              :aria-label="t('mixtape.midi.knobMode')"
              :value="bindings[a]?.mode ?? 'absolute'"
              @change="
                midi.knobOptions(a, {
                  mode: ($event.target as HTMLSelectElement).value as KnobMode
                })
              "
            >
              <option v-for="m in knobModes" :key="m" :value="m">
                {{ t('mixtape.midi.' + m) }}
              </option>
            </select>
            <label
              ><input
                type="checkbox"
                :checked="bindings[a]?.invert"
                @change="
                  midi.knobOptions(a, { invert: ($event.target as HTMLInputElement).checked })
                "
              />{{ t('mixtape.midi.reverse') }}</label
            >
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
  background: var(--bg-elev);
  border: 1px solid var(--border);
  border-radius: 8px;
  box-shadow: 0 14px 48px var(--mixtape-menu-shadow);
  font-size: 13px;
}
.midi-panel::backdrop {
  background: color-mix(in srgb, var(--mixtape-menu-shadow) 65%, transparent);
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
  border-bottom: 1px solid var(--border);
}
h2 {
  flex: 1;
  font-size: 15px;
  margin: 0;
}
button,
select {
  font: inherit;
  color: inherit;
}
button {
  border: 0;
  background: transparent;
  cursor: pointer;
  border-radius: 4px;
}
button:hover:not(:disabled) {
  background: var(--hover);
}
button:focus-visible,
select:focus-visible {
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
  color: var(--text-secondary);
}
select {
  min-width: 0;
  flex: 1;
  padding: 5px 8px;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 4px;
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
.rows {
  padding: 3px 16px 10px;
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
.knob-settings select {
  flex: 0 1 auto;
  padding: 2px 4px;
}
.knob-settings label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.bind:disabled {
  opacity: 0.55;
  cursor: default;
}
</style>
