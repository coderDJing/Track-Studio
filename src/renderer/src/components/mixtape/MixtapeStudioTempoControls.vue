<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { readStudioTempoPreset } from '@shared/mixtapeArrangement'
import type { StudioTempoLane } from '../../composables/mixtape/useStudioTempoLane'
import {
  readTempoScale,
  insertTempoPoint,
  moveTempoPoint
} from '../../composables/mixtape/studioTempoEdit'
import { mixtapeGlobalTempoEnvelope } from '../../composables/mixtape/mixtapeGlobalTempoState'
import { sampleMixtapeMasterGridBpmAtSec } from '../../composables/mixtape/mixtapeMasterGrid'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
const props = defineProps<{ lane: StudioTempoLane; expanded: boolean }>()
const emit = defineEmits<{ expand: [] }>()
const { menu, mode, scale, song, disabled } = props.lane
const { t } = useI18n()
const modes = ['glide', 'manual', 'fixed'] as const
const labels = { glide: 'tempoAuto', manual: 'tempoManual', fixed: 'tempoConstant' } as const
const quickBpms = [120, 124, 128, 132, 140] as const
const quickRamps = [-4, 4, 8] as const
function applyQuickBpm(bpm: number) {
  first.value = bpm
  last.value = bpm
}
function applyQuickRamp(delta: number) {
  const base = Number.isFinite(value.value) && value.value >= 60 ? value.value : 124
  first.value = base
  last.value = Math.min(200, Math.max(60, Number((base + delta).toFixed(2))))
}
function swapTempoEndpoints() {
  const prev = first.value
  first.value = last.value
  last.value = prev
}
function stepField(field: 'first' | 'last', delta: number) {
  const min = screen.value === 'tempoSetMix' ? 60 : 2
  const max = screen.value === 'tempoScale' ? 999 : 200
  const base = field === 'first' ? value.value : endpoint.value
  const safeBase = Number.isFinite(base) ? base : min
  const next = Math.min(max, Math.max(min, Number((safeBase + delta).toFixed(4))))
  if (field === 'first') first.value = next
  else last.value = next
}
function wheelField(field: 'first' | 'last', event: WheelEvent) {
  if (!event.deltaY) return
  const step = event.shiftKey ? 0.1 : 1
  stepField(field, event.deltaY < 0 ? step : -step)
}
type Screen =
  | 'modes'
  | 'context'
  | 'tempoScale'
  | 'tempoSetMix'
  | 'tempoPlayback'
  | 'tempoEditPoint'
  | 'tempoRestore'
const screen = ref<Screen>()
const panel = ref<HTMLElement>()
const position = ref({ left: '0px', top: '0px' })
const anchor = ref({ x: 0, y: 0 })
const first = ref<string | number>(0),
  last = ref<string | number>(0)
const value = computed(() => Number(first.value))
const endpoint = computed(() => Number(last.value))
const fixed = computed(() =>
  readStudioTempoPreset({ mode: 'fixed', bpm: value.value, endBpm: endpoint.value })
)
const range = computed(() => readTempoScale(value.value, endpoint.value))
const key = (id: string) => t('mixtape.studio.' + id)
const current = computed(() =>
  menu.value?.index === undefined ? undefined : menu.value.points[menu.value.index]
)
const hasPair = computed(() => screen.value === 'tempoScale' || screen.value === 'tempoSetMix')
const canSubmit = computed(() => {
  if (disabled.value) return false
  if (screen.value === 'tempoScale') return !!range.value
  if (screen.value === 'tempoSetMix') return !!fixed.value
  if (screen.value === 'tempoRestore') return true
  return Number.isFinite(value.value) && value.value >= 2 && value.value <= 200
})
function fit() {
  props.lane.setRange()
  close()
}
function close() {
  screen.value = undefined
  menu.value = undefined
}
function locate() {
  const el = panel.value
  if (!el) return
  const { x, y } = anchor.value
  const left = Math.max(5, Math.min(x, window.innerWidth - el.offsetWidth - 5))
  const top = Math.max(
    5,
    Math.min(y - el.offsetHeight - 5, window.innerHeight - el.offsetHeight - 5)
  )
  position.value = { left: left + 'px', top: top + 'px' }
}
async function open(page: Screen, event?: MouseEvent) {
  if (event) {
    menu.value = undefined
    const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect()
    anchor.value = { x: bounds.left, y: bounds.top }
  }
  const points = mixtapeGlobalTempoEnvelope.value
  if (page === 'tempoScale') {
    first.value = scale.value.minBpm
    last.value = scale.value.maxBpm
  }
  if (page === 'tempoSetMix') {
    first.value = points[0]?.bpm ?? 128
    last.value = points.at(-1)?.bpm ?? first.value
  }
  if (page === 'tempoEditPoint' && current.value) first.value = current.value.bpm
  if (page === 'tempoPlayback' && menu.value)
    first.value = Number(sampleMixtapeMasterGridBpmAtSec(points, menu.value.sec, 128).toFixed(4))
  screen.value = page
  await nextTick()
  locate()
  const input = panel.value?.querySelector('input')
  if (input) {
    input.focus()
    input.select()
  } else
    panel.value?.querySelector<HTMLButtonElement>('button:enabled')?.focus({ preventScroll: true })
}
watch(menu, (target) => {
  if (!target) {
    if (screen.value === 'context') close()
    return
  }
  anchor.value = { x: target.x, y: target.y }
  void open(mode.value === 'fixed' ? 'tempoSetMix' : 'context')
})
async function select(next: (typeof modes)[number], event?: MouseEvent) {
  emit('expand')
  if (next === 'fixed') {
    await open('tempoSetMix', screen.value ? undefined : event)
    return
  }
  if (next === mode.value || (await props.lane.generate({ mode: next }))) close()
}
function wheelTempoMode(event: WheelEvent) {
  if (disabled.value) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const idx = modes.indexOf(mode.value)
  const next = modes[Math.max(0, Math.min(modes.length - 1, idx + (delta > 0 ? 1 : -1)))]
  if (next && next !== mode.value) {
    void select(next, event as unknown as MouseEvent)
  }
}
function wheelQuickBpms(event: WheelEvent) {
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  let nearestIdx = 0
  let bestDist = Infinity
  for (let i = 0; i < quickBpms.length; i++) {
    const dist = Math.abs(quickBpms[i] - value.value)
    if (dist < bestDist) {
      bestDist = dist
      nearestIdx = i
    }
  }
  const next =
    quickBpms[Math.max(0, Math.min(quickBpms.length - 1, nearestIdx + (delta > 0 ? 1 : -1)))]
  if (next) applyQuickBpm(next)
}
function onFormKeydown(event: KeyboardEvent) {
  if (event.isComposing || event.repeat || event.ctrlKey || event.metaKey) return
  const inInput = event.target instanceof HTMLInputElement
  if (screen.value === 'tempoSetMix' && !inInput && !event.altKey && /^[1-5]$/.test(event.key)) {
    const bpm = quickBpms[Number(event.key) - 1]
    if (bpm) {
      event.preventDefault()
      applyQuickBpm(bpm)
    }
    return
  }
  if (
    screen.value === 'tempoSetMix' &&
    event.code === 'KeyS' &&
    (event.altKey || !inInput) &&
    Number.isFinite(value.value) &&
    Number.isFinite(endpoint.value) &&
    value.value !== endpoint.value
  ) {
    event.preventDefault()
    swapTempoEndpoints()
  } else if (screen.value === 'tempoScale' && event.code === 'KeyF' && (event.altKey || !inInput)) {
    event.preventDefault()
    fit()
  }
}
async function changePoint(action: 'add' | 'delete' | 'edit') {
  const target = menu.value
  if (!target) return
  const { points, index, sec } = target
  const changed =
    action === 'add'
      ? insertTempoPoint(points, sec)
      : index === undefined
        ? points
        : action === 'delete'
          ? points.filter((_, i) => i !== index)
          : moveTempoPoint(points, index, value.value)
  if (changed === points || (await props.lane.edit(changed))) close()
}
async function resetSong() {
  if (song.value && (await song.value.set(song.value.original))) close()
}
async function apply() {
  if (!canSubmit.value) return
  switch (screen.value) {
    case 'tempoScale':
      props.lane.setRange(range.value)
      emit('expand')
      break
    case 'tempoSetMix':
      if (!fixed.value || !(await props.lane.generate(fixed.value))) return
      break
    case 'tempoEditPoint':
      return changePoint('edit')
    case 'tempoPlayback':
      if (!song.value || !(await song.value.set(value.value))) return
      break
    case 'tempoRestore':
      if (!(await props.lane.generate({ mode: 'glide' }))) return
      break
  }
  close()
}
function onShieldKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault()
    close()
    return
  }
  if (!['ArrowDown', 'ArrowUp', '[', ']', 'Home', 'End'].includes(e.key)) return
  if (e.target instanceof HTMLInputElement || !panel.value) return
  const list = [...panel.value.querySelectorAll<HTMLButtonElement>('button:enabled')]
  const i = list.indexOf(document.activeElement as HTMLButtonElement)
  if (!list.length) return
  e.preventDefault()
  const forward = e.key === 'ArrowDown' || e.key === ']'
  const nextIdx =
    e.key === 'Home'
      ? 0
      : e.key === 'End'
        ? list.length - 1
        : (i + (forward ? 1 : -1) + list.length) % list.length
  list[nextIdx].focus()
}
watch(screen, (page, _, onCleanup) => {
  if (!page) return
  window.addEventListener('resize', locate)
  window.addEventListener('blur', close)
  onCleanup(() => {
    window.removeEventListener('resize', locate)
    window.removeEventListener('blur', close)
  })
})
</script>
<template>
  <button
    v-if="!expanded"
    class="tempo-switch"
    type="button"
    :disabled="disabled"
    :aria-expanded="!!screen"
    :aria-label="key('tempoModeMenu')"
    @click="open('modes', $event)"
    @wheel.prevent="wheelTempoMode"
  >
    {{ key(labels[mode]) }}
    <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true">
      <path d="m2 4 4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5" />
    </svg>
  </button>
  <template v-else>
    <BubbleBoxTrigger
      tag="button"
      wrapper-tag="span"
      type="button"
      class="tempo-scale"
      :title="key('tempoScale')"
      :aria-label="key('tempoScale')"
      @click="open('tempoScale', $event)"
    >
      {{ scale.minBpm }}–{{ scale.maxBpm }}
    </BubbleBoxTrigger>
    <div
      class="tempo-modes"
      role="group"
      :aria-label="key('tempoModeMenu')"
      @wheel.prevent="wheelTempoMode"
    >
      <button
        v-for="item in modes"
        :key="item"
        type="button"
        :data-tempo-mode="item"
        :aria-pressed="mode === item"
        :disabled="disabled"
        @click="select(item, $event)"
      >
        {{ key(labels[item]) }}
      </button>
    </div>
  </template>
  <Teleport to="body">
    <div
      v-if="screen"
      class="tempo-shield"
      @mousedown.self.stop.prevent="close"
      @contextmenu.prevent.stop="close"
      @keydown.stop="onShieldKeydown"
    >
      <section ref="panel" class="tempo-popup" :style="position" @mousedown.stop>
        <div v-if="screen === 'modes'" class="tempo-actions">
          <button
            v-for="item in modes"
            :key="item"
            type="button"
            :data-tempo-mode="item"
            :aria-pressed="mode === item"
            :disabled="disabled"
            @click="select(item, $event)"
          >
            {{ key(labels[item]) }}
          </button>
          <hr />
          <button type="button" @click="open('tempoScale')">{{ key('tempoScale') }}</button>
        </div>
        <div v-else-if="screen === 'context' && menu" class="tempo-actions">
          <button v-if="current" data-tempo-edit @click="open('tempoEditPoint')">
            {{ key('tempoEditPoint') }}<span>{{ current.bpm }}</span>
          </button>
          <button v-else-if="mode === 'manual'" data-tempo-add @click="changePoint('add')">
            {{ key('tempoAddPoint') }}
          </button>
          <button
            v-if="
              current &&
              mode === 'manual' &&
              menu.index !== 0 &&
              menu.index !== menu.points.length - 1
            "
            data-tempo-remove
            @click="changePoint('delete')"
          >
            {{ key('tempoDeletePoint') }}<span>Del</span>
          </button>
          <template v-if="song">
            <button data-tempo-song @click="open('tempoPlayback')">
              {{ key('tempoPlayback') }}
            </button>
            <button data-tempo-reset @click="resetSong">
              {{ key('tempoResetTrack') }}<span>{{ song.original }}</span>
            </button>
          </template>
          <hr />
          <button data-tempo-mix @click="open('tempoSetMix')">{{ key('tempoSetMix') }}</button>
          <button data-tempo-range @click="open('tempoScale')">{{ key('tempoScale') }}</button>
          <button data-tempo-restore @click="open('tempoRestore')">
            {{ key('tempoRestore') }}
          </button>
        </div>
        <form v-else class="tempo-form" @submit.prevent="apply" @keydown="onFormKeydown">
          <strong>{{ key(screen) }}</strong>
          <small v-if="screen === 'tempoPlayback'">{{ song?.name }}</small>
          <small v-else-if="screen === 'tempoSetMix'">{{ key('tempoRampHint') }}</small>
          <small v-else-if="screen === 'tempoScale'">{{ key('tempoScaleHint') }}</small>
          <small v-else-if="screen === 'tempoRestore'">{{ key('tempoRestoreHint') }}</small>
          <div v-if="screen !== 'tempoRestore'" class="tempo-values">
            <label
              >{{ hasPair ? key(screen === 'tempoScale' ? 'tempoMin' : 'tempoStart') : 'BPM' }}
              <input
                v-model="first"
                type="number"
                required
                :min="screen === 'tempoSetMix' ? 60 : 2"
                :max="screen === 'tempoScale' ? 999 : 200"
                step="any"
                @keydown.up.exact.prevent="stepField('first', 1)"
                @keydown.down.exact.prevent="stepField('first', -1)"
                @keydown.shift.up.prevent="stepField('first', 0.1)"
                @keydown.shift.down.prevent="stepField('first', -0.1)"
                @wheel.prevent="wheelField('first', $event)"
              />
            </label>
            <label v-if="hasPair"
              >{{ key(screen === 'tempoScale' ? 'tempoMax' : 'tempoEnd') }}
              <input
                v-model="last"
                type="number"
                required
                :min="screen === 'tempoSetMix' ? 60 : 2"
                :max="screen === 'tempoScale' ? 999 : 200"
                step="any"
                @keydown.up.exact.prevent="stepField('last', 1)"
                @keydown.down.exact.prevent="stepField('last', -1)"
                @keydown.shift.up.prevent="stepField('last', 0.1)"
                @keydown.shift.down.prevent="stepField('last', -0.1)"
                @wheel.prevent="wheelField('last', $event)"
              />
            </label>
          </div>
          <div
            v-if="screen === 'tempoSetMix'"
            class="tempo-presets"
            @wheel.prevent="wheelQuickBpms"
          >
            <button
              v-for="bpm in quickBpms"
              :key="bpm"
              type="button"
              :aria-pressed="value === bpm && endpoint === bpm"
              @click="applyQuickBpm(bpm)"
            >
              {{ bpm }}
            </button>
            <button
              v-for="delta in quickRamps"
              :key="'ramp-' + delta"
              type="button"
              :aria-pressed="Number((endpoint - value).toFixed(2)) === delta"
              @click="applyQuickRamp(delta)"
            >
              {{ delta > 0 ? '+' + delta : delta }}
            </button>
            <button
              v-if="Number.isFinite(value) && Number.isFinite(endpoint) && value !== endpoint"
              type="button"
              @click="swapTempoEndpoints"
            >
              ⇄
            </button>
          </div>
          <footer>
            <button v-if="screen === 'tempoScale'" type="button" @click="fit">
              {{ key('tempoFit') }}
            </button>
            <button type="button" @click="close">{{ t('common.cancel') }}</button>
            <button type="submit" :disabled="!canSubmit">{{ key('tempoApply') }}</button>
          </footer>
        </form>
      </section>
    </div>
  </Teleport>
</template>
<style scoped>
button,
input {
  font: inherit;
  font-size: 11px;
  color: var(--text);
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 3px;
  min-height: 20px;
  padding: 1px 4px;
}
button {
  cursor: pointer;
}
button:disabled {
  cursor: default;
  opacity: 0.5;
}
button:hover:enabled {
  background: color-mix(in srgb, var(--accent) 12%, var(--bg-elev));
}
button:focus-visible,
input:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}
button[aria-pressed='true'],
button[aria-expanded='true'] {
  color: var(--studio-amber, var(--accent));
  border-color: currentColor;
  background: color-mix(in srgb, currentColor 12%, var(--bg-elev));
}
.tempo-switch {
  display: flex;
  align-items: center;
  gap: 3px;
}
.tempo-scale {
  font-variant-numeric: tabular-nums;
  color: var(--studio-amber);
  border-color: transparent;
  background: transparent;
  padding: 0 1px;
}
.tempo-modes {
  display: flex;
  width: 100%;
  gap: 1px;
}
.tempo-modes button {
  flex: 1;
  min-width: 0;
  line-height: 18px;
  padding-inline: 0;
  font-size: 10px;
}
.tempo-shield {
  position: fixed;
  inset: 0;
  z-index: 9000;
}
.tempo-popup {
  position: fixed;
  background: var(--bg-elev);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 4px;
  box-shadow: 0 4px 14px color-mix(in srgb, var(--text) 14%, transparent);
  max-height: calc(100vh - 12px);
  max-width: calc(100vw - 12px);
  overflow: auto;
  font-size: 12px;
}
.tempo-actions {
  min-width: 184px;
  padding: 4px;
  display: grid;
}
.tempo-actions button {
  display: flex;
  align-items: center;
  justify-content: space-between;
  text-align: left;
  gap: 16px;
  background: transparent;
  min-height: 25px;
  padding: 3px 8px;
  border-color: transparent;
  font-size: 12px;
}
.tempo-actions button span,
small {
  color: var(--text-secondary);
  font-size: 11px;
}
.tempo-actions button:focus {
  background: color-mix(in srgb, var(--accent) 16%, transparent);
}
hr {
  border: none;
  border-top: 1px solid var(--border);
  margin: 4px;
}
.tempo-form {
  display: grid;
  width: 212px;
  padding: 10px;
  gap: 8px;
}
small {
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.tempo-values {
  display: flex;
  gap: 8px;
}
.tempo-presets {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.tempo-presets button {
  padding: 2px 6px;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
label {
  flex: 1;
  min-width: 0;
  color: var(--text-secondary);
  font-size: 11px;
  display: grid;
  gap: 3px;
}
input {
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  height: 25px;
}
footer {
  display: flex;
  justify-content: flex-end;
  gap: 5px;
  margin-top: 2px;
}
footer button {
  padding: 3px 9px;
}
footer button[type='submit'] {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 18%, var(--bg));
}
</style>
