<script setup lang="ts">
import {
  readExportPreferences,
  isExportTail,
  type ExportFormatChoice,
  type MixtapeExportSettings
} from '@renderer/composables/mixtape/mixtapeExportPreferences'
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
  selection: Boolean,
  sampleSourceKind: String as () => SampleKind,
  outputPath: {
    type: String,
    default: ''
  },
  outputFormat: {
    type: String as () => 'wav' | 'mp3',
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
}>()

const { dialogVisible, closeWithAnimation } = useDialogTransition()

const preferences = readExportPreferences(props.sample, props.outputFormat)
const cueSheet = ref(preferences.cueSheet)
const fixedTail = ref(preferences.tailSec === undefined ? 'auto' : 'fixed')
const tail = ref<number | string>(preferences.tailSec ?? 2)
const tailValid = computed(
  () => props.sample || fixedTail.value === 'auto' || isExportTail(tail.value)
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
const selectionFilename = (kind: SampleKind) =>
  kind === 'full'
    ? props.outputFilename
    : props.outputFilename + ' · ' + t('mixtape.sampleSources.' + kind)
const draftFilename = ref(selectionFilename(selectionKind.value))
watch(selectionKind, (next, previous) => {
  if (draftFilename.value === selectionFilename(previous))
    draftFilename.value = selectionFilename(next)
})
const dialogInnerStyle = computed(() => 'width: 480px; display: flex; flex-direction: column')

const outputPathDisplay = computed(() => {
  return draftPath.value || t('mixtape.outputPathPlaceholder')
})

const formatOptions = computed(() => [
  { label: 'WAV · 16-bit PCM', value: 'wav' },
  { label: 'WAV · 24-bit PCM', value: 'wav24' },
  { label: 'WAV · 32-bit Float', value: 'wav32f' },
  ...(props.sample ? [] : [{ label: 'MP3', value: 'mp3' }])
])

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
    outputFormat: draftFormat.value === 'mp3' ? 'mp3' : 'wav',
    cueSheet: !props.sample && draftFormat.value !== 'mp3' && cueSheet.value,
    ...(!props.sample &&
      fixedTail.value === 'fixed' &&
      isExportTail(tail.value) && { tailSec: tail.value }),
    bitDepth: draftFormat.value === 'wav32f' ? 32 : draftFormat.value === 'wav24' ? 24 : 16,
    ...(props.sampleSourceKind && { selectionKind: selectionKind.value }),
    outputFilename: draftFilename.value
  })
}

const cancel = () => {
  closeWithAnimation(() => {
    emit('cancel')
  })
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
  <div class="dialog unselectable" :class="{ 'dialog-visible': dialogVisible }">
    <div v-dialog-drag="'.dialog-title'" class="inner" :style="dialogInnerStyle">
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
        <div class="form-row">
          <div class="form-label">{{ tLabel('mixtape.outputFormat') }}</div>
          <div class="form-control">
            <BaseSelect
              v-model="draftFormat"
              :options="formatOptions"
              :aria-label="t('mixtape.outputFormat')"
              width="100%"
              :show-bubble="false"
            />
          </div>
        </div>
        <div class="form-row">
          <div class="form-label">{{ tLabel('mixtape.outputPath') }}</div>
          <div class="form-control">
            <bubbleBoxTrigger
              tag="div"
              class="choose-dir"
              :class="{ 'choose-dir--empty': !draftPath }"
              :title="outputPathDisplay"
              @click="handlePickOutputPath"
            >
              {{ outputPathDisplay }}
            </bubbleBoxTrigger>
          </div>
        </div>
        <div v-if="sampleSourceKind" class="form-row">
          <div class="form-label">{{ tLabel('mixtape.exportSource') }}</div>
          <div class="form-control">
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
          <div class="form-label">{{ tLabel('mixtape.exportTail') }}</div>
          <div class="form-control">
            <div class="tail-controls">
              <BaseSelect
                v-model="fixedTail"
                :options="tailChoices"
                :aria-label="t('mixtape.exportTail')"
                width="100%"
                :show-bubble="false"
              />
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
                />
                {{ t('mixtape.exportSecondsUnit') }}
              </label>
            </div>
            <small v-if="fixedTail === 'fixed'" class="tail-hint">{{
              t(tailValid ? 'mixtape.exportTailHint' : 'mixtape.exportTailInvalid')
            }}</small>
          </div>
        </div>
        <div v-if="!sample && draftFormat !== 'mp3'" class="limit-option">
          <singleCheckbox v-model="cueSheet" size="compact">
            {{ t('mixtape.writeCueSheet') }}
          </singleCheckbox>
        </div>
      </div>
      <DialogActionFooter
        :action-label="t('mixtape.outputAction')"
        :action-disabled="!tailValid"
        @confirm="confirm"
        @cancel="cancel"
      />
    </div>
  </div>
</template>

<style lang="scss" scoped>
.tail-controls,
.tail-seconds {
  display: flex;
  align-items: center;
  gap: 8px;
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
.dialog-content {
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
  padding: 0 10px;
  line-height: 28px;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  cursor: pointer;

  &:hover {
    background-color: var(--hover);
    border-color: var(--accent);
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
</style>
