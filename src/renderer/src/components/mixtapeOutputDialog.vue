<script setup lang="ts">
import { formatPlayerTime, formatTransitionTime } from '@shared/playerTime'
import type { TransitionRange } from '../composables/mixtape/transitionPresets'
import type { MixtapeExportPreflight } from '../composables/mixtape/useMixtapeDialogsLayerBindings'
import {
  estimateMixtapeExportBytes,
  formatExportFileSize,
  masterGainRange,
  type MixtapeMixFormat
} from '@shared/mixtapeStudioExport'
import {
  MIXTAPE_VIDEO_THEME_IDS,
  MIXTAPE_VIDEO_THEMES,
  type MixtapeVideoAspect,
  type MixtapeVideoTheme,
  type MixtapeVideoVisualizer
} from '@shared/mixtapeVideoExport'
import MixtapeVideoPreviewCard from './mixtape/MixtapeVideoPreviewCard.vue'
import {
  readExportPreferences,
  isExportTail,
  type ExportFormatChoice,
  type MixtapeExportSettings
} from '@renderer/composables/mixtape/mixtapeExportPreferences'
import {
  EXPORT_PRESETS,
  formatExportRangeFilename,
  nudgeExportMasterGainDb,
  nudgeExportTailSec,
  resolveActiveExportPresetId,
  resolveExportBitDepth,
  resolveExportOutputFormat,
  stepExportListValue,
  type ExportPresetDefinition
} from '@renderer/composables/mixtape/outputDialogControls'
import { resolveExportPresetByShortcut } from '@renderer/composables/mixtape/studioMasterKeyActions'
import { useMixtapeShortcutLabels } from '@renderer/composables/mixtape/useMixtapeShortcutLabels'
import DialogActionFooter from '@renderer/components/DialogActionFooter.vue'
import { SAMPLE_STEM_GROUPS, type SampleKind } from '@shared/mixtapeSampleClips'
import hotkeys from 'hotkeys-js'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { v4 as uuidV4 } from 'uuid'
import { t, tLabel } from '@renderer/utils/translate'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import BaseSelect from '@renderer/components/BaseSelect.vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import singleCheckbox from '@renderer/components/singleCheckbox.vue'
import utils from '@renderer/utils/utils'

const scope = uuidV4()

const props = defineProps({
  sample: Boolean,
  loop: Object as () => TransitionRange | null,
  transition: Object as () => TransitionRange | null,
  preflight: Object as () => MixtapeExportPreflight | null,
  preflightBusy: Boolean,
  durationSec: {
    type: Number,
    default: 0
  },
  selection: Boolean,
  sampleSourceKind: String as () => SampleKind,
  outputPath: {
    type: String,
    default: ''
  },
  outputFormat: {
    type: String as () => MixtapeMixFormat,
    default: 'wav'
  },
  outputFilename: {
    type: String,
    default: ''
  }
})

const emit = defineEmits<{
  (
    event: 'confirm',
    payload: MixtapeExportSettings & {
      outputPath: string
      selectionKind?: SampleKind
      outputFilename: string
    }
  ): void
  (event: 'cancel'): void
  (event: 'resolveClashes'): void
  (event: 'closeGaps'): void
}>()

const { dialogVisible, closeWithAnimation } = useDialogTransition()
const { formatChord } = useMixtapeShortcutLabels()

const ranges = computed(() => {
  const result: { id: 'full' | 'loop' | 'transition'; range?: TransitionRange }[] = [{ id: 'full' }]
  if (!props.sample) {
    for (const id of ['loop', 'transition'] as const) {
      const span = props[id]
      if (span && span.start >= 0 && span.end > span.start)
        result.push({ id, range: { start: span.start, end: span.end } })
    }
  }
  return result
})
const selectedScope = ref('full')
const selectedRange = computed(
  () => ranges.value.find((option) => option.id === selectedScope.value)?.range
)
const preferences = readExportPreferences(props.sample, props.outputFormat)
const masterGainDb = ref(0)
const cueSheet = ref(preferences.cueSheet)
const splitTracks = ref(false)
const exportBuses = ref(false)
const exportStemBuses = ref(false)
const videoAspect = ref<MixtapeVideoAspect>(preferences.videoAspect)
const videoVisualizer = ref<MixtapeVideoVisualizer>(preferences.videoVisualizer)
const videoTheme = ref<MixtapeVideoTheme>(preferences.videoTheme)
const videoWatermark = ref(preferences.videoWatermark)
const fixedTail = ref(preferences.tailSec === undefined ? 'auto' : 'fixed')
const tail = ref<number | string>(preferences.tailSec ?? 2)
const tailValid = computed(
  () =>
    props.sample || !!selectedRange.value || fixedTail.value === 'auto' || isExportTail(tail.value)
)
const tailChoices = computed(() => [
  { value: 'auto', label: t('mixtape.exportTailAuto') },
  { value: 'fixed', label: t('mixtape.exportTailFixed') }
])
const selectionKind = ref<SampleKind>(props.sampleSourceKind ?? 'full')
const sourceOptions = computed(() =>
  ['full', ...Object.keys(SAMPLE_STEM_GROUPS)].map((value) => ({
    value,
    label: t('mixtape.sampleSources.' + value)
  }))
)
const draftPath = ref(props.outputPath)
const draftFormat = ref<ExportFormatChoice>(preferences.format)
const effectiveDurationSec = computed(() => {
  if (selectedRange.value) {
    return Math.max(0, selectedRange.value.end - selectedRange.value.start)
  }
  return props.durationSec > 0 ? props.durationSec : 0
})
const exportEstimateSummary = computed(() => {
  if (effectiveDurationSec.value <= 0) return ''
  const bytes = estimateMixtapeExportBytes(effectiveDurationSec.value, draftFormat.value)
  return t('mixtape.outputEstimateSummary', {
    duration: formatPlayerTime(effectiveDurationSec.value),
    size: formatExportFileSize(bytes)
  })
})
const selectionFilename = (kind: SampleKind) =>
  kind === 'full'
    ? props.outputFilename
    : props.outputFilename + ' · ' + t('mixtape.sampleSources.' + kind)
const draftFilename = ref(selectionFilename(selectionKind.value))
watch(selectionKind, (next, previous) => {
  if (draftFilename.value === selectionFilename(previous))
    draftFilename.value = selectionFilename(next)
})
const preflightIssues = computed(() => {
  const p = props.preflight
  if (!p) return []
  const items: string[] = []
  if (p.clashCount > 0) {
    items.push(t('mixtape.studio.exportPreflightClashes', { count: p.clashCount }))
  }
  if (p.gapCount > 0) {
    items.push(t('mixtape.studio.exportPreflightGaps', { count: p.gapCount }))
  }
  if (p.missingCount > 0) {
    items.push(t('mixtape.studio.exportPreflightMissing', { count: p.missingCount }))
  }
  return items
})

const dialogInnerStyle =
  'width: min(480px, calc(100vw - 24px)); max-height: calc(100vh - 28px); display: flex; flex-direction: column'
const rangeName = (span?: TransitionRange) => formatExportRangeFilename(props.outputFilename, span)
watch(selectedRange, (next, previous) => {
  if (draftFilename.value === rangeName(previous)) draftFilename.value = rangeName(next)
  if (!next) selectedScope.value = 'full'
})

const outputPathDisplay = computed(() => draftPath.value || t('mixtape.outputPathPlaceholder'))

const formatOptions = computed(() => [
  { label: 'WAV · 16-bit PCM', value: 'wav' },
  { label: 'WAV · 24-bit PCM', value: 'wav24' },
  { label: 'WAV · 32-bit Float', value: 'wav32f' },
  ...(props.sample
    ? []
    : [
        { label: 'FLAC · 24-bit', value: 'flac' },
        { label: 'MP3 · 320 kbps', value: 'mp3' },
        { label: 'MP4 · 1080p Video', value: 'mp4' }
      ])
])

const exportPresets = EXPORT_PRESETS

const activeExportPresetId = computed(() =>
  resolveActiveExportPresetId(draftFormat.value, masterGainDb.value, cueSheet.value)
)

const applyExportPreset = (preset: ExportPresetDefinition) => {
  draftFormat.value = preset.format
  masterGainDb.value = preset.gainDb
  if (preset.format.startsWith('wav')) cueSheet.value = preset.cueSheet
}

const wheelMasterGain = (event: WheelEvent) => {
  if (!event.deltaY) return
  const step = (event.shiftKey ? 0.1 : 0.5) * (event.deltaY < 0 ? 1 : -1)
  masterGainDb.value = nudgeExportMasterGainDb(masterGainDb.value, step)
}

const wheelTail = (event: WheelEvent) => {
  if (!event.deltaY) return
  const step = (event.shiftKey ? 0.1 : 0.5) * (event.deltaY < 0 ? 1 : -1)
  tail.value = nudgeExportTailSec(tail.value, step, 0)
}

const stepByWheel = <T,>(list: readonly T[], current: T, e: WheelEvent) =>
  stepExportListValue(list, current, e.deltaX, e.deltaY)

const onExportPresetWheel = (event: WheelEvent) => {
  const ids = exportPresets.map((p) => p.id)
  const currentId = (activeExportPresetId.value || exportPresets[0].id) as (typeof ids)[number]
  const nextId = stepByWheel(ids, currentId, event)
  const preset = nextId ? exportPresets.find((p) => p.id === nextId) : undefined
  if (preset) applyExportPreset(preset)
}

const onExportSpanWheel = (event: WheelEvent) => {
  const ids = ranges.value.map((r) => r.id)
  const nextId = stepByWheel(ids, selectedScope.value as (typeof ids)[number], event)
  if (nextId) selectedScope.value = nextId
}

const onFormatWheel = (event: WheelEvent) => {
  const values = formatOptions.value.map((opt) => opt.value as ExportFormatChoice)
  const next = stepByWheel(values, draftFormat.value, event)
  if (next) draftFormat.value = next
}

const onSourceKindWheel = (event: WheelEvent) => {
  const values = sourceOptions.value.map((opt) => opt.value as SampleKind)
  const next = stepByWheel(values, selectionKind.value, event)
  if (next) selectionKind.value = next
}

const onTailModeWheel = (event: WheelEvent) => {
  const next = stepByWheel(['auto', 'fixed'] as const, fixedTail.value as 'auto' | 'fixed', event)
  if (next) fixedTail.value = next
}

const onVideoAspectWheel = (event: WheelEvent) => {
  const next = stepByWheel(['16:9', '9:16'] as const, videoAspect.value, event)
  if (next) videoAspect.value = next
}

const onVideoVisualizerWheel = (event: WheelEvent) => {
  const next = stepByWheel(
    ['waveform', 'spectrum', 'minimal'] as const,
    videoVisualizer.value,
    event
  )
  if (next) videoVisualizer.value = next
}

const onVideoThemeWheel = (event: WheelEvent) => {
  const next = stepByWheel(MIXTAPE_VIDEO_THEME_IDS, videoTheme.value, event)
  if (next) videoTheme.value = next
}

const cycleVideoVisualizer = () => {
  const list = ['waveform', 'spectrum', 'minimal'] as const
  videoVisualizer.value = list[(list.indexOf(videoVisualizer.value) + 1) % list.length]
}

const handlePickOutputPath = async () => {
  const result = (await window.electron.ipcRenderer.invoke('select-folder', false)) as
    string[] | null
  const nextPath = Array.isArray(result) ? result[0] : ''
  if (nextPath) {
    draftPath.value = nextPath
  }
}

const confirm = () => {
  if (!tailValid.value) return
  emit('confirm', {
    outputPath: draftPath.value,
    outputFormat: resolveExportOutputFormat(draftFormat.value),
    range: selectedRange.value,
    ...(!props.sample && { masterGainDb: masterGainDb.value }),
    cueSheet:
      !props.sample &&
      !selectedRange.value &&
      draftFormat.value.startsWith('wav') &&
      cueSheet.value,
    splitTracks:
      !props.sample && !selectedRange.value && draftFormat.value !== 'mp4' && splitTracks.value,
    exportBuses: !props.sample && draftFormat.value !== 'mp4' && exportBuses.value,
    exportStemBuses: !props.sample && draftFormat.value !== 'mp4' && exportStemBuses.value,
    ...(!props.sample &&
      draftFormat.value === 'mp4' && {
        videoOptions: {
          aspect: videoAspect.value,
          visualizer: videoVisualizer.value,
          theme: videoTheme.value,
          watermark: videoWatermark.value.trim().slice(0, 60)
        }
      }),
    ...(!props.sample &&
      !selectedRange.value &&
      fixedTail.value === 'fixed' &&
      isExportTail(tail.value) && { tailSec: tail.value }),
    bitDepth: resolveExportBitDepth(draftFormat.value),
    ...(props.sampleSourceKind && { selectionKind: selectionKind.value }),
    outputFilename: draftFilename.value
  })
}

const cancel = () => {
  closeWithAnimation(() => {
    emit('cancel')
  })
}

const onMasterGainKeydown = (event: KeyboardEvent) => {
  if (event.ctrlKey || event.metaKey || event.altKey) return
  if (event.key === 'Home' || (!event.shiftKey && (event.key === '0' || event.code === 'KeyR'))) {
    event.preventDefault()
    masterGainDb.value = 0
  } else if (event.key === 'PageUp' || event.key === 'PageDown') {
    event.preventDefault()
    masterGainDb.value = nudgeExportMasterGainDb(
      masterGainDb.value,
      event.key === 'PageUp' ? 2 : -2
    )
  }
}

const onTailKeydown = (event: KeyboardEvent) => {
  if (event.ctrlKey || event.metaKey || event.altKey) return
  if (event.key === 'Home') {
    event.preventDefault()
    tail.value = 2
  } else if (event.key === 'PageUp' || event.key === 'PageDown') {
    event.preventDefault()
    tail.value = nudgeExportTailSec(tail.value, event.key === 'PageUp' ? 2 : -2, 2)
  }
}

const onRangeGroupKeydown = (event: KeyboardEvent) => {
  if (event.ctrlKey || event.metaKey || event.altKey) return
  const isLeft = event.key === 'ArrowLeft' || event.code === 'BracketLeft' || event.key === '['
  const isRight = event.key === 'ArrowRight' || event.code === 'BracketRight' || event.key === ']'
  if (!isLeft && !isRight && event.key !== 'Home' && event.key !== 'End') return
  const group = event.currentTarget as HTMLElement | null
  if (!group) return
  const buttons = [...group.querySelectorAll<HTMLButtonElement>('button:enabled')]
  if (buttons.length < 2) return
  const idx = buttons.indexOf(document.activeElement as HTMLButtonElement)
  event.preventDefault()
  event.stopPropagation()
  const nextIdx =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? buttons.length - 1
        : ((idx < 0 ? 0 : idx) + (isRight ? 1 : -1) + buttons.length) % buttons.length
  buttons[nextIdx]?.focus({ preventScroll: true })
  buttons[nextIdx]?.click()
}

const onDialogKeydown = (event: KeyboardEvent) => {
  if (event.isComposing || event.repeat) return
  if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key === 'Enter') {
    event.preventDefault()
    event.stopPropagation()
    confirm()
    return
  }
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
  const target = event.target as HTMLElement | null
  if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
  if (!props.sample) {
    const presetId = resolveExportPresetByShortcut(event.key)
    if (presetId) {
      const preset = exportPresets.find((item) => item.id === presetId)
      if (preset) {
        event.preventDefault()
        applyExportPreset(preset)
      }
      return
    }
  }
  if (
    ranges.value.length > 1 &&
    (event.code === 'BracketLeft' ||
      event.code === 'BracketRight' ||
      event.key === '[' ||
      event.key === ']')
  ) {
    event.preventDefault()
    const ids = ranges.value.map((r) => r.id)
    const idx = Math.max(0, ids.indexOf(selectedScope.value as (typeof ids)[number]))
    const dir = event.code === 'BracketRight' || event.key === ']' ? 1 : -1
    selectedScope.value = ids[(idx + dir + ids.length) % ids.length]
    return
  }
  if (event.code === 'KeyB') {
    event.preventDefault()
    void handlePickOutputPath()
  } else if (
    event.code === 'KeyC' &&
    !props.sample &&
    !selectedRange.value &&
    draftFormat.value.startsWith('wav')
  ) {
    event.preventDefault()
    cueSheet.value = !cueSheet.value
  } else if (
    event.code === 'KeyT' &&
    !props.sample &&
    !selectedRange.value &&
    draftFormat.value !== 'mp4'
  ) {
    event.preventDefault()
    splitTracks.value = !splitTracks.value
  }
}

onMounted(() => {
  hotkeys('E,Enter', scope, () => {
    confirm()
    return false
  })
  hotkeys('Esc', scope, () => {
    cancel()
    return false
  })
  utils.setHotkeysScpoe(scope)
})

onUnmounted(() => {
  utils.delHotkeysScope(scope)
})
</script>

<template>
  <div
    class="dialog unselectable"
    :class="{ 'dialog-visible': dialogVisible }"
    @keydown="onDialogKeydown"
  >
    <div
      v-dialog-drag="'.dialog-title'"
      class="inner"
      role="dialog"
      aria-modal="true"
      :style="dialogInnerStyle"
    >
      <div class="dialog-title dialog-header">
        <span>{{
          t(
            selection
              ? 'mixtape.exportSelection'
              : sample
                ? 'mixtape.sampleExport'
                : 'mixtape.outputDialogTitle'
          )
        }}</span>
      </div>
      <div class="dialog-content">
        <div
          v-if="!sample && preflight"
          class="export-preflight"
          :class="{ 'is-warn': preflightIssues.length > 0 }"
          data-export-preflight
        >
          <span class="export-preflight__text">
            {{
              preflightIssues.length > 0
                ? t('mixtape.studio.exportPreflightWarn', { items: preflightIssues.join(' · ') })
                : t('mixtape.studio.exportPreflightOk')
            }}
          </span>
          <div
            v-if="preflight.clashCount > 0 || preflight.gapCount > 0"
            class="export-preflight__actions"
          >
            <button
              v-if="preflight.clashCount > 0"
              type="button"
              class="export-preflight__btn"
              :disabled="preflightBusy"
              @click="emit('resolveClashes')"
            >
              {{ t('mixtape.studio.exportPreflightFixClashes') }}
            </button>
            <button
              v-if="preflight.gapCount > 0"
              type="button"
              class="export-preflight__btn"
              :disabled="preflightBusy"
              @click="emit('closeGaps')"
            >
              {{ t('mixtape.studio.exportPreflightFixGaps') }}
            </button>
          </div>
        </div>
        <div v-if="!sample" class="form-row">
          <div class="form-label">{{ tLabel('mixtape.studio.exportPreset.label') }}</div>
          <div class="form-control">
            <div
              class="range-options"
              role="group"
              :aria-label="t('mixtape.studio.exportPreset.label')"
              @wheel.prevent="onExportPresetWheel"
              @keydown="onRangeGroupKeydown"
            >
              <bubbleBoxTrigger
                v-for="(preset, idx) in exportPresets"
                :key="preset.id"
                tag="button"
                wrapper-tag="span"
                type="button"
                :data-export-preset="preset.id"
                :aria-pressed="activeExportPresetId === preset.id"
                :title="t('mixtape.studio.exportPreset.' + preset.id + 'Hint')"
                :shortcut="String(idx + 1)"
                @click="applyExportPreset(preset)"
                @keydown.enter.stop
              >
                {{ t('mixtape.studio.exportPreset.' + preset.id) }}
              </bubbleBoxTrigger>
            </div>
          </div>
        </div>
        <div v-if="ranges.length > 1" class="form-row">
          <div class="form-label">{{ tLabel('mixtape.studio.exportSpan.label') }}</div>
          <div class="form-control">
            <div
              class="range-options"
              role="group"
              :aria-label="t('mixtape.studio.exportSpan.label')"
              @wheel.prevent="onExportSpanWheel"
              @keydown="onRangeGroupKeydown"
            >
              <button
                v-for="option in ranges"
                :key="option.id"
                type="button"
                :data-export-scope="option.id"
                :aria-pressed="option.id === selectedScope"
                @click="selectedScope = option.id"
                @keydown.enter.stop
              >
                {{ t('mixtape.studio.exportSpan.' + option.id) }}
              </button>
            </div>
            <div v-if="selectedRange" class="range-time">
              {{ formatTransitionTime(selectedRange.start) }} –
              {{ formatTransitionTime(selectedRange.end) }} ·
              {{ formatTransitionTime(selectedRange.end - selectedRange.start) }}
            </div>
          </div>
        </div>
        <div class="form-row">
          <div class="form-label">{{ tLabel('mixtape.outputFormat') }}</div>
          <div class="form-control" @wheel.prevent="onFormatWheel">
            <BaseSelect
              v-model="draftFormat"
              :options="formatOptions"
              :aria-label="t('mixtape.outputFormat')"
              width="100%"
              :show-bubble="false"
            />
            <small v-if="exportEstimateSummary" class="tail-hint" data-export-estimate>{{
              exportEstimateSummary
            }}</small>
          </div>
        </div>
        <div class="form-row">
          <div class="form-label">{{ tLabel('mixtape.outputPath') }}</div>
          <div class="form-control">
            <bubbleBoxTrigger
              tag="button"
              type="button"
              class="choose-dir"
              :class="{ 'choose-dir--empty': !draftPath }"
              :title="outputPathDisplay"
              shortcut="B"
              @click="handlePickOutputPath"
            >
              {{ outputPathDisplay }}
            </bubbleBoxTrigger>
          </div>
        </div>
        <div v-if="sampleSourceKind" class="form-row">
          <div class="form-label">{{ tLabel('mixtape.exportSource') }}</div>
          <div class="form-control" @wheel.prevent="onSourceKindWheel">
            <BaseSelect
              v-model="selectionKind"
              :options="sourceOptions"
              width="100%"
              :aria-label="t('mixtape.exportSource')"
            />
          </div>
        </div>
        <div class="form-row">
          <div class="form-label">{{ tLabel('mixtape.outputFilename') }}</div>
          <div class="form-control">
            <input v-model="draftFilename" class="text-input" type="text" />
          </div>
        </div>
        <div v-if="!sample" class="form-row">
          <label for="export-master-gain" class="form-label">{{
            tLabel('mixtape.studio.exportGain')
          }}</label>
          <div class="form-control">
            <div class="export-gain">
              <input
                id="export-master-gain"
                v-model.number="masterGainDb"
                type="range"
                v-bind="masterGainRange"
                :aria-valuetext="masterGainDb.toFixed(1) + ' dB'"
                @wheel.prevent="wheelMasterGain"
                @dblclick="masterGainDb = 0"
                @keydown="onMasterGainKeydown"
              />
              <bubbleBoxTrigger
                tag="button"
                type="button"
                :title="t('mixtape.studio.resetExportGain')"
                :aria-label="t('mixtape.studio.resetExportGain')"
                @click="masterGainDb = 0"
              >
                {{ masterGainDb > 0 ? '+' : '' }}{{ masterGainDb.toFixed(1) }} dB
              </bubbleBoxTrigger>
            </div>
            <small class="tail-hint">{{ t('mixtape.studio.exportGainHint') }}</small>
          </div>
        </div>
        <div v-if="!sample && !selectedRange" class="form-row">
          <div class="form-label">{{ tLabel('mixtape.exportTail') }}</div>
          <div class="form-control">
            <div class="tail-controls">
              <div class="tail-mode-wrap" @wheel.prevent="onTailModeWheel">
                <BaseSelect
                  v-model="fixedTail"
                  :options="tailChoices"
                  :aria-label="t('mixtape.exportTail')"
                  width="100%"
                  :show-bubble="false"
                />
              </div>
              <label v-if="fixedTail === 'fixed'" class="tail-seconds">
                <input
                  v-model.number="tail"
                  class="text-input"
                  type="number"
                  min="0"
                  max="10"
                  step="any"
                  :aria-invalid="!tailValid"
                  :aria-label="t('mixtape.exportTailSeconds')"
                  @wheel.prevent="wheelTail"
                  @dblclick="tail = 2"
                  @keydown="onTailKeydown"
                />
                {{ t('mixtape.exportSecondsUnit') }}
              </label>
            </div>
            <small v-if="fixedTail === 'fixed'" class="tail-hint">{{
              t(tailValid ? 'mixtape.exportTailHint' : 'mixtape.exportTailInvalid')
            }}</small>
          </div>
        </div>
        <div v-if="!sample && !selectedRange && draftFormat.startsWith('wav')" class="limit-option">
          <singleCheckbox v-model="cueSheet" size="compact">
            {{ t('mixtape.writeCueSheet') }}
          </singleCheckbox>
        </div>
        <div v-if="!sample && !selectedRange && draftFormat !== 'mp4'" class="limit-option">
          <bubbleBoxTrigger tag="span" :title="t('mixtape.studio.splitTracksHint')">
            <singleCheckbox v-model="splitTracks" size="compact" data-export-split-tracks>
              {{ t('mixtape.studio.splitTracks') }}
            </singleCheckbox>
          </bubbleBoxTrigger>
        </div>
        <div v-if="!sample && draftFormat !== 'mp4'" class="limit-option">
          <bubbleBoxTrigger tag="span" :title="t('mixtape.studio.exportBusesHint')">
            <singleCheckbox v-model="exportBuses" size="compact" data-export-buses>
              {{ t('mixtape.studio.exportBuses') }}
            </singleCheckbox>
          </bubbleBoxTrigger>
        </div>
        <div v-if="!sample && draftFormat !== 'mp4'" class="limit-option">
          <bubbleBoxTrigger tag="span" :title="t('mixtape.studio.exportStemBusesHint')">
            <singleCheckbox v-model="exportStemBuses" size="compact" data-export-stem-buses>
              {{ t('mixtape.studio.exportStemBuses') }}
            </singleCheckbox>
          </bubbleBoxTrigger>
        </div>
        <template v-if="!sample && draftFormat === 'mp4'">
          <MixtapeVideoPreviewCard
            :aspect="videoAspect"
            :visualizer="videoVisualizer"
            :theme="videoTheme"
            :watermark="videoWatermark"
            :mix-title="draftFilename.replace(/\.(wav|mp3|flac|mp4)$/i, '')"
            @cycle-visualizer="cycleVideoVisualizer"
            @cycle-aspect="videoAspect = videoAspect === '16:9' ? '9:16' : '16:9'"
            @wheel-theme="onVideoThemeWheel"
          />
          <div class="form-row">
            <div class="form-label">{{ tLabel('mixtape.studio.videoAspect.label') }}</div>
            <div class="form-control">
              <div
                class="range-options"
                role="group"
                @wheel.prevent="onVideoAspectWheel"
                @keydown="onRangeGroupKeydown"
              >
                <button
                  v-for="ratio in ['16:9', '9:16'] as const"
                  :key="ratio"
                  type="button"
                  :data-video-aspect="ratio"
                  :aria-pressed="videoAspect === ratio"
                  @click="videoAspect = ratio"
                  @keydown.enter.stop
                >
                  {{
                    t('mixtape.studio.videoAspect.' + (ratio === '16:9' ? 'landscape' : 'portrait'))
                  }}
                </button>
              </div>
            </div>
          </div>
          <div class="form-row">
            <div class="form-label">{{ tLabel('mixtape.studio.videoVisualizer.label') }}</div>
            <div class="form-control">
              <div
                class="range-options"
                role="group"
                @wheel.prevent="onVideoVisualizerWheel"
                @keydown="onRangeGroupKeydown"
              >
                <button
                  v-for="vis in ['waveform', 'spectrum', 'minimal'] as const"
                  :key="vis"
                  type="button"
                  :data-video-visualizer="vis"
                  :aria-pressed="videoVisualizer === vis"
                  @click="videoVisualizer = vis"
                  @keydown.enter.stop
                >
                  {{ t('mixtape.studio.videoVisualizer.' + vis) }}
                </button>
              </div>
            </div>
          </div>
          <div class="form-row">
            <div class="form-label">{{ tLabel('mixtape.studio.videoTheme.label') }}</div>
            <div class="form-control">
              <div
                class="range-options"
                role="group"
                @wheel.prevent="onVideoThemeWheel"
                @keydown="onRangeGroupKeydown"
              >
                <button
                  v-for="themeId in MIXTAPE_VIDEO_THEME_IDS"
                  :key="themeId"
                  type="button"
                  :data-video-theme="themeId"
                  :aria-pressed="videoTheme === themeId"
                  @click="videoTheme = themeId"
                  @keydown.enter.stop
                >
                  <span
                    class="theme-swatch"
                    :style="{ background: MIXTAPE_VIDEO_THEMES[themeId].accent }"
                    aria-hidden="true"
                  />
                  {{ t('mixtape.studio.videoTheme.' + themeId) }}
                </button>
              </div>
            </div>
          </div>
          <div class="form-row">
            <div class="form-label">{{ tLabel('mixtape.studio.videoWatermark.label') }}</div>
            <div class="form-control">
              <input
                v-model="videoWatermark"
                class="text-input"
                type="text"
                maxlength="60"
                data-video-watermark
                :placeholder="t('mixtape.studio.videoWatermark.placeholder')"
                @keydown.stop
              />
            </div>
          </div>
          <div class="limit-option">
            <small class="tail-hint" data-export-video-hint>{{
              t('mixtape.studio.videoExportHint')
            }}</small>
          </div>
        </template>
      </div>
      <DialogActionFooter
        :action-label="t('mixtape.outputAction')"
        :action-shortcut="formatChord('Mod+Enter')"
        :action-disabled="!tailValid"
        @confirm="confirm"
        @cancel="cancel"
      />
    </div>
  </div>
</template>

<style lang="scss" scoped>
.export-gain {
  display: flex;
  align-items: center;
  gap: 10px;
  input {
    min-width: 0;
    margin: 0;
    accent-color: var(--accent);
    flex: 1;
    cursor: pointer;
  }
  button {
    color: var(--text);
    border: 1px solid var(--border);
    background: var(--bg-elev);
    font: 12px var(--font-mono, monospace);
    min-width: 76px;
    padding: 4px 6px;
    cursor: pointer;
  }
  button:hover {
    background: var(--hover);
  }
  :focus-visible {
    outline: 1px solid var(--accent);
  }
}
.tail-controls,
.tail-seconds {
  display: flex;
  align-items: center;
  gap: 8px;
}
.tail-mode-wrap {
  flex: 1;
  min-width: 0;
}
.tail-seconds {
  flex: none;
  color: var(--text-secondary);
}
.tail-seconds .text-input {
  width: 65px;
}
.tail-hint {
  display: block;
  margin-top: 4px;
  color: var(--text-secondary);
}
.limit-option {
  margin-inline-start: 112px;
  color: var(--text-secondary);
  font-size: 12px;
}
.limit-option :deep(.text) {
  color: inherit;
}
.range-options {
  display: flex;
  flex-wrap: wrap;
  gap: 3px;
}
.range-options button {
  flex: 1 0 auto;
  padding: 5px;
  color: var(--text);
  font: inherit;
  font-size: 12px;
  background: var(--bg-elev);
  border: 1px solid var(--border);
  border-radius: 3px;
  cursor: pointer;
}
.range-options button:hover {
  background: var(--hover);
}
.range-options button[aria-pressed='true'] {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 14%, var(--bg-elev));
}
.range-time {
  margin-top: 5px;
  font-size: 12px;
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}
.dialog-content {
  min-height: 0;
  overflow-y: auto;
  padding: 16px 18px 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  flex: 1 1 auto;
}

.form-row {
  display: flex;
  gap: 12px;
  align-items: center;
}

.form-label {
  width: 100px;
  flex: 0 0 100px;
  text-align: right;
  font-size: 14px;
  color: var(--text);
}

.form-control {
  flex: 1 1 auto;
  min-width: 0;
}

/* BaseSelect 自带横向 padding 且未设 border-box，必须显式收敛，否则 width:100% 会溢出 */
.form-control :deep(.base-select) {
  box-sizing: border-box;
  width: 100%;
  height: 30px;
}

/* 与 BaseSelect 的 28px 内容高 + 1px 边框保持一致，三个控件外高统一为 30px */
.choose-dir,
.text-input {
  width: 100%;
  height: 30px;
  box-sizing: border-box;
  border: 1px solid var(--border);
  border-radius: 5px;
  background-color: var(--bg-elev);
  color: var(--text);
  font-size: 14px;
}

.choose-dir {
  display: block;
  padding: 0 10px;
  line-height: 28px;
  text-align: left;
  font-family: inherit;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  cursor: pointer;

  &:hover,
  &:focus-visible {
    background-color: var(--hover);
    border-color: var(--accent);
    outline: none;
  }
}

.choose-dir--empty {
  color: var(--text-secondary);
}

.text-input {
  padding: 0 10px;
  outline: none;

  &:focus {
    border-color: var(--accent);
  }
}
.theme-swatch {
  display: inline-block;
  width: 8px;
  height: 8px;
  margin-right: 4px;
  border-radius: 50%;
  vertical-align: middle;
}
.export-preflight {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  padding: 6px 10px;
  border-radius: 5px;
  border: 1px solid color-mix(in srgb, var(--studio-sample, #2ea043) 45%, var(--border));
  background: color-mix(in srgb, var(--studio-sample, #2ea043) 10%, var(--bg-elev));
  color: var(--text);
  font-size: 12px;
  line-height: 1.4;
}
.export-preflight.is-warn {
  border-color: color-mix(in srgb, var(--studio-amber, #d97706) 55%, var(--border));
  background: color-mix(in srgb, var(--studio-amber, #d97706) 12%, var(--bg-elev));
}
.export-preflight__text {
  min-width: 0;
  flex: 1 1 180px;
}
.export-preflight__actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.export-preflight__btn {
  appearance: none;
  border: 1px solid color-mix(in srgb, var(--studio-amber, #d97706) 55%, var(--border));
  border-radius: 4px;
  background: var(--bg-elev);
  color: var(--text);
  font-size: 11px;
  padding: 3px 8px;
  cursor: pointer;
  white-space: nowrap;
}
.export-preflight__btn:hover:not(:disabled) {
  background: var(--hover);
  border-color: var(--studio-amber, #d97706);
}
.export-preflight__btn:disabled {
  opacity: 0.45;
  cursor: default;
}
</style>
