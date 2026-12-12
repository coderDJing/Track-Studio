<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { markerShortcut } from '../../composables/mixtape/mixtapeShortcuts'
import { formatTransitionTime } from '@shared/playerTime'
import { markerColors, type MarkerColor, type StudioMarker } from '@shared/mixtapeStudioMarkers'
import type { useStudioMarkers } from '../../composables/mixtape/useStudioMarkers'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
const { markers, duration, project } = defineProps<{
  markers: ReturnType<typeof useStudioMarkers>
  duration: number
  project: string
}>()
const { t } = useI18n()
const name = ref('')
const visible = defineModel<boolean>('visible', { required: true })
const menu = useTemplateRef<HTMLElement>('menu')
const field = useTemplateRef<HTMLInputElement>('field')
const color = ref<MarkerColor>('amber')
const fixedTime = ref<number>()
const editing = ref<StudioMarker>()

function reset() {
  fixedTime.value = undefined
  editing.value = undefined
  name.value = ''
  color.value = 'amber'
}
watch(
  () => project,
  () => {
    menu.value?.hidePopover()
    reset()
  }
)
function openAt(sec: number, marker?: StudioMarker) {
  if (!menu.value || !duration || markers.busy.value) return
  fixedTime.value = sec
  editing.value = marker
  name.value = marker?.name ?? ''
  color.value = marker?.color ?? 'amber'
  menu.value.showPopover()
  menu.value.scrollTop = 0
  void nextTick(() => {
    field.value?.focus()
    field.value?.select()
  })
}
defineExpose({ openAt })
function shortcut(event: KeyboardEvent) {
  if (
    event.key !== markerShortcut ||
    event.repeat ||
    event.defaultPrevented ||
    event.isComposing ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    !duration ||
    !menu.value ||
    document.querySelector('[aria-modal="true"], .dialog-visible, :popover-open') ||
    (event.target instanceof HTMLElement &&
      event.target.closest('input,select,textarea,[contenteditable="true"]'))
  )
    return
  event.preventDefault()
  openAt(markers.atCursor())
}
onMounted(() => window.addEventListener('keydown', shortcut))
onUnmounted(() => window.removeEventListener('keydown', shortcut))

async function save() {
  const previous = editing.value
  const label = name.value.trim()
  const currentProject = project
  const quick = fixedTime.value !== undefined
  if (previous && !label) return
  if (previous && previous.name === label && (previous.color ?? 'amber') === color.value) {
    menu.value?.hidePopover()
    return
  }
  const saved = previous
    ? await markers.edit(previous, { ...previous, name: label, color: color.value })
    : await markers.add(label, color.value, fixedTime.value)
  if (!saved || project !== currentProject) return
  visible.value = true
  if (quick) menu.value?.hidePopover()
  reset()
}
async function rename(marker: StudioMarker, event: Event) {
  const input = event.target as HTMLInputElement
  const value = input.value.trim()
  if (value && value !== marker.name) await markers.edit(marker, { ...marker, name: value })
  input.value = markers.items.value.find((m) => m.id === marker.id)?.name ?? marker.name
}
</script>
<template>
  <BubbleBoxTrigger
    tag="button"
    type="button"
    class="marker-menu"
    popovertarget="studio-marker-list"
    :aria-label="t('mixtape.studio.markers')"
    :title="t('mixtape.studio.markerHint')"
    :shortcut="markerShortcut"
    aria-haspopup="dialog"
  >
    <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 2v12m1-11h8l-2 3 2 3H4" /></svg>
  </BubbleBoxTrigger>
  <section
    id="studio-marker-list"
    ref="menu"
    popover="auto"
    role="dialog"
    :aria-label="t('mixtape.studio.markers')"
    @beforetoggle="
      ($event: ToggleEvent) => {
        if ($event.newState === 'closed') reset()
      }
    "
    @keydown.stop
  >
    <header>
      <strong>{{ t('mixtape.studio.markers') }}</strong>
      <span v-if="fixedTime !== undefined">{{ formatTransitionTime(fixedTime) }}</span>
      <kbd v-else>{{ markerShortcut }}</kbd>
    </header>
    <form @submit.prevent="save">
      <input
        ref="field"
        v-model="name"
        :disabled="markers.busy.value"
        :aria-label="t('mixtape.studio.markerName')"
        :placeholder="t('mixtape.studio.markerName')"
      />
      <div class="palette">
        <button
          v-for="choice in markerColors"
          :key="choice"
          type="button"
          :style="{ '--swatch': 'var(--marker-' + choice + ')' }"
          :aria-label="t('mixtape.studio.markerColors.' + choice)"
          :aria-pressed="color === choice"
          :data-marker-color="choice"
          :disabled="markers.busy.value"
          @click="color = choice"
        >
          <span v-if="color === choice">✓</span>
        </button>
      </div>
      <button
        type="submit"
        :disabled="
          !duration || markers.busy.value || !markers.ready.value || (!!editing && !name.trim())
        "
      >
        {{
          t(
            editing
              ? 'common.save'
              : fixedTime !== undefined
                ? 'mixtape.studio.addMarker'
                : 'mixtape.studio.markHere'
          )
        }}
      </button>
    </form>
    <button v-if="!markers.ready.value && project" type="button" @click="markers.reload()">
      {{ t('common.retry') }}
    </button>
    <template v-if="fixedTime === undefined">
      <div v-for="marker in markers.items.value" :key="marker.id" class="marker-row">
        <BubbleBoxTrigger
          tag="button"
          type="button"
          wrapper-tag="span"
          :disabled="marker.sec > duration"
          :title="t('mixtape.studio.jumpMarker')"
          @click="markers.jump(marker)"
          >{{ formatTransitionTime(marker.sec) }}</BubbleBoxTrigger
        >
        <BubbleBoxTrigger
          tag="button"
          type="button"
          wrapper-tag="span"
          class="color-edit"
          :style="{ '--swatch': 'var(--marker-' + (marker.color ?? 'amber') + ')' }"
          :title="t('mixtape.studio.editMarker')"
          :aria-label="t('mixtape.studio.editMarker') + ' · ' + marker.name"
          :disabled="markers.busy.value"
          @click="openAt(marker.sec, marker)"
        />
        <input
          :value="marker.name"
          :disabled="markers.busy.value"
          :aria-label="t('mixtape.studio.markerName')"
          @change="rename(marker, $event)"
          @keydown.enter="($event.target as HTMLInputElement).blur()"
        />
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          :title="t('mixtape.studio.moveMarker')"
          :aria-label="t('mixtape.studio.moveMarker')"
          :disabled="markers.busy.value"
          @click="markers.edit(marker, { ...marker, sec: markers.atCursor() })"
          >↦</BubbleBoxTrigger
        >
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          :title="t('common.delete')"
          :aria-label="t('common.delete') + ' · ' + marker.name"
          :disabled="markers.busy.value"
          @click="markers.edit(marker, null)"
          >×</BubbleBoxTrigger
        >
      </div>
    </template>
  </section>
</template>
<style scoped>
.marker-menu {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg-elev);
  color: var(--text-secondary);
  cursor: pointer;
  anchor-name: --studio-markers;
}
.marker-menu svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
}
#studio-marker-list {
  position: fixed;
  inset: auto;
  position-anchor: --studio-markers;
  position-area: bottom span-left;
  position-try-fallbacks: flip-inline;
  justify-self: end;
  box-sizing: border-box;
  max-height: min(350px, calc(100vh - 110px));
  overflow: auto;
  width: 318px;
  max-width: 90vw;
  padding: 10px;
  margin: 4px 0;
  background: var(--bg-elev);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 4px;
  font: inherit;
  font-size: 12px;
  box-shadow: 0 6px 18px var(--mixtape-menu-shadow);
}
header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-variant-numeric: tabular-nums;
}
header span,
kbd {
  color: var(--text-secondary);
  font: inherit;
}
form,
.marker-row {
  display: flex;
  gap: 5px;
  align-items: center;
  margin-top: 6px;
}
form {
  display: grid;
  grid-template-columns: 1fr auto;
}
form input {
  grid-column: 1 / -1;
}
.palette {
  display: flex;
  gap: 7px;
  padding-inline: 2px;
}
.palette button,
.marker-row .color-edit {
  color: var(--bg-elev);
  background: var(--swatch);
  padding: 0;
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  border: 0;
  border-radius: 50%;
}
.marker-row .color-edit {
  width: 13px;
  height: 13px;
}
.palette button[aria-pressed='true'] {
  outline: 1px solid var(--text);
  outline-offset: 1px;
}
button:enabled {
  cursor: pointer;
}
form button[type='submit']:enabled {
  background: color-mix(in srgb, var(--accent) 14%, var(--bg));
  color: var(--accent-text);
  border-color: var(--accent);
}
button:enabled:hover,
input:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}
input {
  min-width: 0;
  flex: 1;
}
input,
form button,
.marker-row button {
  font: inherit;
  color: var(--text);
  background: var(--bg);
  border: 1px solid var(--border);
  padding: 3px 6px;
  border-radius: 3px;
}
.marker-row > span:first-child button {
  min-width: 62px;
}
.marker-row button {
  font-variant-numeric: tabular-nums;
}
button:disabled {
  opacity: 0.5;
}
</style>
