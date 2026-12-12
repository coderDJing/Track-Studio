<script setup lang="ts">
import { computed, inject, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useVstInsertion } from '../../composables/mixtape/useVstInsertion'
import { VST_SLOTS, VST_MIX_ID } from '@shared/mixtapeVst'
import type { useMixtape } from '../../composables/useMixtape'
import type { useStudioVst } from '../../composables/mixtape/useStudioVst'
import { vstMotionRange } from '../../composables/mixtape/useVstFavorites'
import { useVstTake } from '../../composables/mixtape/useVstTake'
import { studioSelectionKey } from '../../composables/mixtape/useStudioLoopRegion'
import { masterClock } from '../../composables/mixtape/timelineBeatNavigation'
import { mixtapeGlobalTempoPhaseOffsetSec } from '../../composables/mixtape/mixtapeGlobalTempoState'
import { fitVstBlock } from '../../composables/mixtape/studioVstBlock'
import MixtapeVstBlock from './MixtapeVstBlock.vue'
import MixtapeVstRuler from './MixtapeVstRuler.vue'
import MixtapeVstPad from './MixtapeVstPad.vue'
import MixtapeVstCurve from './MixtapeVstCurve.vue'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
const { v, mix } = defineProps<{
  v: ReturnType<typeof useStudioVst>
  mix: ReturnType<typeof useMixtape>
}>()
const { t } = useI18n()
const {
  catalog,
  scanning,
  inspecting,
  slot,
  chain,
  usedSlots,
  chosen,
  locked,
  param,
  parameters,
  paramId,
  value,
  error
} = v
const {
  editor,
  gestures,
  solo,
  toggleSolo,
  wet,
  preview,
  previewEnd,
  toggle,
  armed,
  pending,
  input,
  release,
  held
} = useVstTake(v, mix)
defineExpose({
  finishTake() {
    if (armed.value || pending.value) void toggle()
  }
})
const xy = ref(false)
const axes = computed(() => parameters.value.filter((p) => p.automate))
watch([() => slot.value?.id, () => axes.value.map((p) => p.id).join(',')], () => {
  xy.value = false
})
function selectCurve(event: Event) {
  paramId.value = Number((event.target as HTMLSelectElement).value)
  xy.value = false
}
function togglePad() {
  xy.value = !xy.value
  if (xy.value && !param.value?.automate) paramId.value = axes.value[0]?.id
}
const hint = computed(() => t(v.master ? 'mixtape.studio.vstMasterHelp' : 'mixtape.studio.vstHint'))
const busy = computed(() => locked.value || pending.value || armed.value || editor.capturing.value)
const browse = ref(!slot.value)
const search = ref('')
const index = computed(() => chain.value.findIndex((s) => s.id === slot.value?.id))
const matches = computed(() => {
  const q = search.value.trim().toLowerCase()
  return catalog.value.effects.filter((e) => (e.name + ' ' + e.vendor).toLowerCase().includes(q))
})
const { zoom, view, favorites } = v
const { presets, add } = useVstInsertion(v, editor, browse, search)
const starred = computed(() => favorites.value.some((p) => p.id === slot.value?.uid))
const naming = ref(false)
const nameField = ref<HTMLInputElement>()
const presetName = ref('')
const withMotion = ref(false)
const motion = computed(() => vstMotionRange(slot.value?.lanes ?? []))
const duplicate = computed(() =>
  favorites.value.some(
    (p) =>
      p.uid === slot.value?.uid &&
      p.id !== p.uid &&
      p.name.toLowerCase() === presetName.value.trim().toLowerCase()
  )
)
watch(
  [() => slot.value?.id, browse],
  () => {
    naming.value = false
  },
  { flush: 'sync' }
)
watch(v.nameRequest, () => {
  if (slot.value) void namePreset(slot.value.id)
})
async function namePreset(id: string) {
  if (busy.value) return
  choose(id)
  presetName.value = ''
  withMotion.value = !!motion.value
  naming.value = true
  await nextTick()
  nameField.value?.focus()
}
function saveNamed() {
  if (!presetName.value.trim() || duplicate.value || busy.value || inspecting.value || error.value)
    return
  const name = presetName.value,
    motion = withMotion.value
  editor.capturePreset(() => {
    if (v.storePreset(name, motion)) naming.value = false
  })
}
const selection = inject(studioSelectionKey)
const { block } = v
const suggested = computed(() => {
  const line = v.timeline.value
  if (!line) return
  const length = Math.min(86400, line.snap.sourceDurationSec)
  if (!(length > 0)) return
  const at = (time: number) =>
    Math.min(
      length,
      Math.max(
        0,
        line.snap.timeMap.mapLocalToSource(
          Math.max(0, Math.min(line.end - line.start, time - line.start))
        )
      )
    )
  const picked = selection?.value
  if (picked) {
    const start = at(picked.start),
      end = at(picked.end)
    if (end - start >= 0.01) return { start, end }
  }
  if (motion.value && motion.value.start < length) {
    const start = Math.max(0, motion.value.start - 0.05)
    return { start, end: Math.min(length, motion.value.end + 0.05) }
  }
  const clock = masterClock(mixtapeGlobalTempoPhaseOffsetSec.value)
  const head = mix.playheadSec.value
  const start = head >= line.start && head < line.end ? head : line.start
  const end = clock ? clock.timeAt(clock.beatAt(start) + 16) : start + 8
  const from = at(start)
  if (end <= line.end && at(end) > from) return { start: from, end: at(end) }
  const last = clock ? clock.timeAt(clock.beatAt(line.end) - 16) : line.end - 8
  return fitVstBlock(from, length - at(last), length)
})
async function toggleBlock() {
  const current = slot.value
  if (!current || busy.value || !suggested.value) return
  const range = current.range ? undefined : suggested.value
  if ((await v.change({ range })) && slot.value?.id === current.id) {
    if (range) v.focusRange(range.start, range.end)
    else zoom.value = undefined
  }
}
function focus() {
  if (zoom.value) zoom.value = undefined
  else if (block.value) v.focusRange(block.value.start, block.value.end)
  else {
    const points = v.display.value
    const range = vstMotionRange([{ id: 0, points }])
    if (range) v.focusRange(range.start, range.end)
    if (!zoom.value) v.focusRange(v.cursor.value - 4, v.cursor.value + 4)
  }
}
const { live, streaming } = v
const actions = [
  { label: 'vstUp', icon: '↑', delta: -1 },
  { label: 'vstDown', icon: '↓', delta: 1 },
  { label: 'vstRemove', icon: '×', delta: 0 }
] as const
watch(slot, (s, previous) => {
  if (!s || !previous) browse.value = !s
})
function choose(id: string) {
  chosen.value = id
  browse.value = false
}
const mixSelected = computed(() => param.value?.id === VST_MIX_ID && !xy.value)
const canMix = computed(
  () =>
    !locked.value && !pending.value && !inspecting.value && !!param.value && !editor.capturing.value
)
function selectMix() {
  if (!canMix.value) return
  paramId.value = VST_MIX_ID
  xy.value = false
}
function adjustMix(e: Event) {
  if (!canMix.value) return
  if (!xy.value) selectMix()
  input((e.target as HTMLInputElement).valueAsNumber, VST_MIX_ID)
}
function saveMix() {
  if (gestures.down.value.has(VST_MIX_ID)) void gestures.lift([VST_MIX_ID])
}
</script>
<template>
  <div class="rack" data-vst-rack @keydown.stop>
    <aside>
      <button
        type="button"
        data-vst-browse
        :aria-pressed="browse"
        :disabled="busy || (usedSlots >= VST_SLOTS && !!slot)"
        @click="browse = !browse || !slot"
      >
        ＋ {{ t('mixtape.studio.vstAdd') }} <small>{{ usedSlots }}/{{ VST_SLOTS }}</small>
      </button>
      <div class="slots" :aria-label="t('mixtape.studio.vstChain')">
        <div
          v-for="(s, i) in chain"
          :key="s.id"
          class="slot-row"
          :class="{ muted: solo && s.id !== solo }"
        >
          <BubbleBoxTrigger
            tag="button"
            wrapper-tag="div"
            type="button"
            :title="t('mixtape.studio.vstSlotHint', { name: s.name })"
            :disabled="busy"
            :aria-pressed="!browse && slot?.id === s.id"
            :data-vst-slot="i"
            @contextmenu.stop.prevent="namePreset(s.id)"
            @click="choose(s.id)"
            ><i :class="{ bypassed: s.bypass }" /><span
              >{{ i + 1 }} · {{ s.name }}</span
            ></BubbleBoxTrigger
          >
          <BubbleBoxTrigger
            v-if="chain.length > 1"
            tag="button"
            wrapper-tag="span"
            type="button"
            :data-vst-solo="i"
            :aria-label="t('mixtape.studio.vstSolo', { name: s.name })"
            :title="t('mixtape.studio.vstSolo', { name: s.name })"
            :aria-pressed="solo === s.id"
            :disabled="busy || s.bypass"
            @click="toggleSolo(s.id)"
            >S</BubbleBoxTrigger
          >
        </div>
        <BubbleBoxTrigger
          v-for="s in v.trimmedSlots.value"
          :key="s.id"
          tag="button"
          wrapper-tag="div"
          type="button"
          class="trimmed"
          data-vst-trimmed
          :disabled="busy"
          :aria-label="t('mixtape.studio.vstDeleteTrimmed', { name: s.name })"
          :title="t('mixtape.studio.vstDeleteTrimmed', { name: s.name })"
          @click="v.removeTrimmed(s.id)"
          >× <span>{{ t('mixtape.studio.vstTrimmed') }} · {{ s.name }}</span></BubbleBoxTrigger
        >
      </div>
    </aside>
    <section v-if="browse || !slot" class="browse">
      <header>
        <input
          v-model="search"
          type="search"
          :placeholder="t('mixtape.studio.vstSearch')"
          :aria-label="t('mixtape.studio.vstSearch')"
        />
        <BubbleBoxTrigger
          v-for="action in ['scan', 'folder'] as const"
          :key="action"
          tag="button"
          wrapper-tag="span"
          type="button"
          :data-vst-action="action"
          :title="hint"
          :disabled="scanning || busy"
          @click="v.load(action)"
          >{{
            t(action === 'scan' ? 'mixtape.studio.vstScan' : 'mixtape.studio.vstFolder')
          }}</BubbleBoxTrigger
        >
      </header>
      <div v-if="scanning" class="empty" role="status">{{ t('mixtape.studio.vstWaiting') }}</div>
      <div v-else-if="!matches.length && !presets.length" class="empty">
        {{ t(search ? 'mixtape.studio.vstNone' : 'mixtape.studio.vstEmpty') }}
      </div>
      <div v-else class="matches">
        <div v-for="{ e, p, label, width } in presets" :key="p.id + '-saved'" class="preset">
          <BubbleBoxTrigger
            tag="button"
            type="button"
            wrapper-tag="span"
            :title="t('mixtape.studio.vstLoadPreset', { name: label })"
            :disabled="busy || inspecting || usedSlots >= VST_SLOTS"
            :data-vst-preset="p.uid"
            @click="add(e, p)"
            >★ <span>{{ label }}</span
            ><small>{{
              width ? '∿ ' + width.toFixed(2) + ' s' : Math.round(p.mix * 100) + '%'
            }}</small></BubbleBoxTrigger
          >
          <BubbleBoxTrigger
            tag="button"
            type="button"
            wrapper-tag="span"
            :title="t('mixtape.studio.vstForgetPreset')"
            :aria-label="t('mixtape.studio.vstForgetPreset')"
            data-vst-unstar
            @click="v.saveFavorite(p.id)"
            >×</BubbleBoxTrigger
          >
        </div>
        <BubbleBoxTrigger
          v-for="e in matches"
          :key="e.uid"
          tag="button"
          wrapper-tag="div"
          type="button"
          :data-vst-add="e.uid"
          :disabled="busy || inspecting || usedSlots >= VST_SLOTS"
          :title="[e.name, e.vendor, e.version].join(' · ')"
          @click="add(e)"
          >＋ <span>{{ e.name }}</span
          ><small>{{ e.vendor }}</small></BubbleBoxTrigger
        >
      </div>
      <BubbleBoxTrigger
        v-if="catalog.failed.length"
        tag="small"
        :title="catalog.failed.join(' · ')"
        >{{ t('mixtape.studio.vstSkipped', { n: catalog.failed.length }) }}</BubbleBoxTrigger
      >
    </section>
    <form
      v-else-if="naming"
      class="naming"
      @submit.prevent="saveNamed"
      @keydown.esc.prevent.stop="!editor.capturing.value && (naming = false)"
    >
      <strong>{{ t('mixtape.studio.vstSaveAs') }} · {{ slot.name }}</strong>
      <header>
        <input
          ref="nameField"
          v-model="presetName"
          type="text"
          maxlength="64"
          autocomplete="off"
          data-vst-name
          :disabled="editor.capturing.value"
          :aria-label="t('mixtape.studio.vstName')"
          :placeholder="t('mixtape.studio.vstName')"
        />
        <button
          type="submit"
          data-vst-save-as
          :disabled="busy || inspecting || !!error || !presetName.trim() || duplicate"
        >
          {{ t('common.save') }}
        </button>
        <button type="button" :disabled="editor.capturing.value" @click="naming = false">
          {{ t('common.cancel') }}
        </button>
      </header>
      <label v-if="motion"
        ><input
          v-model="withMotion"
          type="checkbox"
          :disabled="editor.capturing.value"
          data-vst-include-motion
        />
        {{ t('mixtape.studio.vstMotion', { s: motion.width.toFixed(2) }) }}</label
      >
      <small role="status">{{
        t(
          duplicate
            ? 'mixtape.studio.vstDuplicate'
            : withMotion && motion
              ? 'mixtape.studio.vstMotionHint'
              : 'mixtape.studio.vstPresetHint'
        )
      }}</small>
    </form>
    <section v-else class="edit">
      <header>
        <select
          v-if="param"
          data-vst-parameter
          :value="param.id"
          :disabled="locked || pending || editor.capturing.value"
          :aria-label="t('mixtape.studio.vstParam')"
          @change="selectCurve"
        >
          <option
            v-for="p in parameters"
            :key="p.id"
            :value="p.id"
            :disabled="armed && !p.automate"
          >
            {{ v.traces.value.has(p.id) ? '◉ ' : slot.lanes.some((l) => l.id === p.id) ? '● ' : ''
            }}{{ p.name }}
          </option>
        </select>
        <span v-else>{{ slot.name }}</span>
        <BubbleBoxTrigger
          v-if="axes.length >= 2"
          tag="button"
          type="button"
          wrapper-tag="span"
          data-vst-xy
          :aria-pressed="xy"
          :disabled="locked || pending || editor.capturing.value"
          :title="t('mixtape.studio.vstXYHint')"
          @click="togglePad"
          >XY</BubbleBoxTrigger
        >
        <BubbleBoxTrigger
          v-if="v.hasEditor.value"
          tag="button"
          type="button"
          wrapper-tag="span"
          data-vst-editor
          :aria-pressed="editor.opened.value"
          :disabled="editor.loading.value || editor.capturing.value || pending || locked"
          :title="t('mixtape.studio.vstEditorHint')"
          @click="editor.toggle"
        >
          {{
            t(editor.loading.value ? 'mixtape.studio.vstEditorOpening' : 'mixtape.studio.vstEditor')
          }}
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          v-if="editor.opened.value"
          tag="button"
          type="button"
          wrapper-tag="span"
          :disabled="busy"
          :class="{ 'has-state': slot.state }"
          data-vst-state
          :aria-label="t('mixtape.studio.vstCapture')"
          :title="t('mixtape.studio.vstCaptureHint')"
          @click="editor.captureState"
        >
          <svg
            width="13"
            height="13"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            aria-hidden="true"
          >
            <path d="M2 2h9l3 3v9H2zM5 2v4h6V2M5 14V9h6v5" />
          </svg>
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          v-else-if="slot.state"
          tag="button"
          type="button"
          wrapper-tag="span"
          :disabled="busy || editor.loading.value"
          data-vst-clear-state
          :aria-label="t('mixtape.studio.vstClearState')"
          :title="t('mixtape.studio.vstClearStateHint')"
          @click="v.change({ state: undefined })"
        >
          {{ t('mixtape.studio.vstClearState') }}
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          v-if="param"
          tag="button"
          type="button"
          wrapper-tag="span"
          :disabled="busy"
          :aria-label="t(block ? 'mixtape.studio.vstBlockPreview' : 'mixtape.studio.vstPreview')"
          :title="t(block ? 'mixtape.studio.vstBlockPreview' : 'mixtape.studio.vstPreview')"
          data-vst-preview
          :aria-pressed="previewEnd !== undefined"
          @click="preview"
          >{{ previewEnd !== undefined ? '■' : '▶' }}</BubbleBoxTrigger
        >
        <BubbleBoxTrigger
          v-if="param"
          tag="button"
          wrapper-tag="span"
          type="button"
          :title="t(v.sample ? 'mixtape.studio.vstClipZoomHint' : 'mixtape.studio.vstZoomHint')"
          :aria-pressed="!!zoom"
          data-vst-zoom
          @click="focus"
        >
          {{
            zoom
              ? t(v.sample ? 'mixtape.studio.vstFullClip' : 'mixtape.studio.vstFull')
              : t('mixtape.studio.vstZoom')
          }}
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          :disabled="busy || !suggested || previewEnd !== undefined"
          data-vst-block
          :title="
            t(
              block
                ? v.sample
                  ? 'mixtape.studio.vstReleaseClip'
                  : 'mixtape.studio.vstReleaseBlock'
                : 'mixtape.studio.vstCreateBlock'
            )
          "
          :aria-pressed="!!block"
          @click="toggleBlock"
        >
          {{ t('mixtape.studio.vstBlock') }}
        </BubbleBoxTrigger>
        <button
          type="button"
          data-vst-bypass
          :disabled="busy"
          :aria-pressed="slot.bypass"
          @click="v.change({ bypass: !slot.bypass })"
        >
          {{ t('mixtape.studio.vstBypass') }}
        </button>
        <BubbleBoxTrigger
          v-for="a in actions"
          :key="a.delta"
          tag="button"
          type="button"
          wrapper-tag="span"
          :aria-label="t('mixtape.studio.' + a.label)"
          :title="t('mixtape.studio.' + a.label)"
          :data-vst-move="a.delta"
          :disabled="busy || index + a.delta < 0 || index + a.delta >= chain.length"
          @click="a.delta ? v.move(a.delta) : v.remove()"
          >{{ a.icon }}</BubbleBoxTrigger
        >
      </header>
      <MixtapeVstRuler
        v-if="param && !xy && v.timeline.value"
        :model="v"
        :disabled="busy || previewEnd !== undefined"
        @seek="mix.transitionAudio.seek"
      />
      <MixtapeVstBlock
        v-if="block && !xy"
        :model="v"
        :disabled="busy || previewEnd !== undefined"
      />
      <div v-if="!param" class="empty">
        {{ error || t(inspecting ? 'mixtape.studio.vstWaiting' : 'mixtape.studio.vstNoParams') }}
      </div>
      <MixtapeVstPad
        v-else-if="xy && axes.length >= 2"
        :model="v"
        :params="axes"
        :gestures="gestures"
        :recording="armed"
        :pending="pending"
        @select="paramId = $event"
      />
      <MixtapeVstCurve v-else :model="v" :recording="armed || pending" />
      <footer v-if="param">
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          :title="hint"
          data-vst-record
          :aria-pressed="armed"
          :disabled="pending || locked || editor.capturing.value || (!armed && !param.automate)"
          @click="toggle"
          >{{ armed ? '■' : '●' }} F9</BubbleBoxTrigger
        >
        <span v-if="param.id === VST_MIX_ID" class="wet-note">{{
          t('mixtape.studio.vstMixDraw')
        }}</span>
        <label v-else
          ><span>{{ param.name }}</span
          ><input
            data-vst-value
            type="range"
            min="0"
            max="1"
            :step="param.steps ? 1 / param.steps : 0.0001"
            :value="held ?? value"
            :disabled="locked || pending"
            @input="input(($event.target as HTMLInputElement).valueAsNumber)"
            @change="release"
            @lostpointercapture="release"
            @blur="release"
          /><output>{{ ((held ?? value) * 100).toFixed(1) }}%</output></label
        >
        <button type="button" :disabled="busy" @click="v.setCurve([])">
          {{ t('mixtape.studio.vstReset') }}
        </button>
      </footer>
    </section>
    <div class="level">
      <output v-if="!browse && v.pointSummary.value" class="interval">{{
        v.pointSummary.value
      }}</output>
      <output v-else-if="param && !browse && zoom" class="interval"
        >{{ view.left.toFixed(2) }} – {{ (view.left + view.width).toFixed(2) }} s</output
      >
      <div v-if="slot && !browse" class="preset-actions">
        <BubbleBoxTrigger
          tag="button"
          type="button"
          wrapper-tag="span"
          :disabled="busy || inspecting || !!error || naming"
          data-vst-star
          :title="t('mixtape.studio.vstPresetHint')"
          @click="editor.capturePreset(() => v.storePreset())"
          @contextmenu.stop.prevent="namePreset(slot.id)"
        >
          {{ starred ? '★' : '☆' }}
          {{ t(starred ? 'mixtape.studio.vstUpdatePreset' : 'mixtape.studio.vstPreset') }}
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          tag="button"
          type="button"
          wrapper-tag="span"
          :disabled="busy || inspecting || !!error"
          :title="t('mixtape.studio.vstSaveAs')"
          :aria-label="t('mixtape.studio.vstSaveAs')"
          :aria-pressed="naming"
          data-vst-new-preset
          @click="naming ? (naming = false) : namePreset(slot.id)"
          >＋</BubbleBoxTrigger
        >
      </div>
      <div v-if="slot && !browse" class="wet">
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          data-vst-select-mix
          :aria-pressed="mixSelected"
          :class="{ writing: v.traces.value.has(VST_MIX_ID) }"
          :disabled="!canMix"
          :title="t('mixtape.studio.vstMixHint')"
          @click="selectMix"
        >
          <svg
            width="14"
            height="12"
            viewBox="0 0 16 12"
            fill="none"
            stroke="currentColor"
            aria-hidden="true"
          >
            <path d="M1 10L6 3L10 8L15 1" />
            <circle cx="6" cy="3" r="1.6" />
            <circle cx="10" cy="8" r="1.6" /></svg
          >{{ t('mixtape.studio.fxMix') }}
        </BubbleBoxTrigger>
        <output>{{ Math.round(wet * 100) }}%</output>
        <input
          type="range"
          data-vst-mix
          min="0"
          max="1"
          step=".01"
          :value="wet"
          :aria-label="t('mixtape.studio.vstMixParam')"
          :disabled="!canMix"
          @input="adjustMix"
          @change="saveMix"
          @lostpointercapture="saveMix"
          @blur="saveMix"
        />
      </div>
      <div v-if="browse && catalog.folders.length" class="folders">
        <strong>{{ t('mixtape.studio.vstFolders') }}</strong>
        <BubbleBoxTrigger
          v-for="path in catalog.folders"
          :key="path"
          wrapper-tag="div"
          tag="button"
          type="button"
          :title="t('mixtape.studio.vstForget', { path })"
          :aria-label="t('mixtape.studio.vstForget', { path })"
          :disabled="scanning || busy"
          data-vst-forget
          @click="v.load('forget', path)"
        >
          <span dir="rtl">{{ path }}</span> ×
        </BubbleBoxTrigger>
      </div>
      <BubbleBoxTrigger
        v-if="slot && !browse"
        tag="button"
        type="button"
        wrapper-tag="span"
        data-vst-live
        :aria-pressed="live"
        :disabled="busy"
        :title="t(v.master ? 'mixtape.studio.masterLiveHint' : 'mixtape.studio.vstMonitorHint')"
        @click="live = !live"
      >
        <i :class="{ bypassed: !live || !streaming || slot.bypass }" />
        {{
          t(
            live
              ? 'mixtape.studio.vstMonitor'
              : v.master
                ? 'mixtape.studio.masterCommitted'
                : 'mixtape.studio.vstRender'
          )
        }}
      </BubbleBoxTrigger>
      <BubbleBoxTrigger v-else tag="small" :title="hint">{{
        t('mixtape.studio.vstApply')
      }}</BubbleBoxTrigger>
    </div>
  </div>
</template>
<style scoped>
.rack {
  font-size: 11px;
  display: grid;
  grid-template-rows: minmax(0, 1fr);
  grid-template-columns: minmax(128px, 1fr) minmax(0, 3.4fr) minmax(105px, 0.82fr);
  gap: 10px;
  height: clamp(98px, calc(100cqh - 38px), 166px);
}
aside,
section,
.level {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
aside,
section {
  min-height: 0;
}
header,
footer,
label,
button {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}
button,
input,
select {
  font: inherit;
  color: inherit;
  min-width: 0;
  accent-color: var(--studio-sample);
}
button,
input[type='search'],
input[type='text'],
select {
  height: 22px;
  box-sizing: border-box;
  background: var(--bg-elev);
  border: 1px solid var(--border);
  border-radius: 3px;
  padding: 0 6px;
}
button {
  cursor: pointer;
  white-space: nowrap;
  justify-content: center;
}
button.has-state,
button:hover:enabled,
button[aria-pressed='true'] {
  color: var(--studio-sample);
  border-color: currentColor;
}
button[data-vst-live][aria-pressed='true'],
button[data-vst-record][aria-pressed='true'] {
  opacity: 1;
}
button[data-vst-record][aria-pressed='true'] {
  color: var(--studio-transition);
  background: color-mix(in srgb, var(--studio-transition) 15%, transparent);
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
button:focus-visible,
input:focus-visible,
select:focus-visible {
  outline: 1px solid var(--studio-transition);
}
select,
header input,
.edit :deep(.vst-graph),
footer label,
input[type='range'],
header > span:not(:has(button)) {
  flex: 1;
}
header select {
  min-width: 60px;
}
.edit:has(.vst-strip) :deep(.vst-graph) {
  min-height: 22px;
}
.edit header {
  flex: none;
  overflow-x: auto;
  scrollbar-width: thin;
}
.edit header > span:has(button),
.edit header > button {
  flex-shrink: 0;
}
.level {
  justify-content: center;
  gap: 4px;
  min-height: 0;
}
.interval {
  font-size: 11px;
  color: var(--studio-sample);
  white-space: nowrap;
}
.wet-note {
  flex: 1;
  min-width: 0;
  font-size: 11px;
  color: var(--text-secondary);
}
.wet {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
}
.wet button {
  height: 17px;
  gap: 3px;
  padding: 0 3px;
  background: none;
  border-color: transparent;
}
.wet button.writing {
  color: var(--studio-transition);
  border-color: currentColor;
}
.wet output {
  font-size: 11px;
}
.level .wet {
  flex-wrap: wrap;
}
.level input {
  flex-basis: 100%;
  width: 100%;
}
input[type='range'] {
  margin: 0;
  cursor: pointer;
}
output,
small {
  margin-left: auto;
  font-variant-numeric: tabular-nums;
}
small,
.empty {
  color: var(--text-secondary);
}
.empty {
  margin: auto;
  text-align: center;
}
.folders {
  overflow: auto;
  scrollbar-width: thin;
  flex: 1;
}
.folders button {
  width: 100%;
  justify-content: space-between;
  border-color: transparent;
}
.folders span {
  direction: rtl;
  text-align: left;
}
.slots,
.matches {
  overflow: auto;
  scrollbar-width: thin;
  min-height: 0;
}
.matches {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr));
  gap: 2px;
}
.naming {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 5px;
  justify-content: safe center;
  overflow: auto;
}
.naming strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex-shrink: 0;
}
.naming small {
  margin: 0;
}
.preset-actions {
  display: flex;
  gap: 3px;
}
.preset-actions > span:first-child {
  flex: 1;
  min-width: 0;
}
.preset-actions button[data-vst-star] {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
}
.preset-actions button[data-vst-new-preset] {
  width: 22px;
  padding: 0;
}
.preset {
  display: flex;
  min-width: 0;
  color: var(--studio-sample);
}
.preset > span:first-child {
  min-width: 0;
  flex: 1;
}
.level button {
  width: 100%;
  justify-content: center;
  white-space: nowrap;
}
.preset small {
  flex-shrink: 0;
}
.slot-row {
  display: flex;
  align-items: center;
  gap: 2px;
}
.slot-row > div {
  flex: 1;
  min-width: 0;
}
.slot-row.muted [data-vst-slot] {
  opacity: 0.65;
}
.slots button[data-vst-solo] {
  font-size: 11px;
  padding: 0 5px;
}
.slots button[data-vst-solo][aria-pressed='true'] {
  color: var(--studio-transition);
  background: color-mix(in srgb, var(--studio-transition) 15%, transparent);
  border-color: currentColor;
}
.slots button.trimmed {
  color: var(--text-secondary);
}
.matches button,
.slots button {
  width: 100%;
  justify-content: start;
  border-color: transparent;
  background: transparent;
}
button span,
button small,
header > span,
footer label span {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
footer label span {
  max-width: 26%;
}
i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--studio-sample);
  flex: none;
}
i.bypassed {
  background: var(--text-secondary);
}
@container fx (max-height:172px) {
  .edit,
  .level {
    gap: 2px;
  }
  .edit :deep(.vst-ruler),
  .edit :deep(.vst-strip) {
    margin-bottom: -2px;
  }
  .edit :deep(.vst-graph) {
    min-height: 32px;
  }
  .edit header {
    gap: 3px;
  }
  .edit header button {
    padding-inline: 4px;
  }
  .edit:has(.vst-strip) :deep(.vst-graph) {
    min-height: 18px;
  }
  .rack {
    height: calc(100cqh - 28px);
    min-height: 96px;
  }
  button,
  select,
  input[type='search'] {
    height: 18px;
  }
}
@container fx (max-width:700px) {
  .rack {
    grid-template-columns: 116px minmax(0, 1fr) 120px;
    gap: 6px;
  }
  .interval {
    font-size: 10px;
  }
  aside > button,
  .level button {
    padding-inline: 3px;
  }
  .browse header {
    overflow: auto;
    scrollbar-width: thin;
    flex: none;
  }
  .browse header input {
    min-width: 70px;
  }
}
@container fx (max-width:500px) {
  .rack {
    display: flex;
    flex-direction: column;
    height: auto;
  }
  aside {
    max-height: 88px;
  }
  section {
    min-height: 136px;
  }
  .level {
    padding-bottom: 4px;
  }
}
</style>
