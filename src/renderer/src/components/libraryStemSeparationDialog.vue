<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import hotkeys from 'hotkeys-js'
import { t } from '@renderer/utils/translate'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useDemucsUltraModel, type StemProfile } from '@renderer/composables/useDemucsUltraModel'
import StemWaveformPreview from '@renderer/components/StemWaveformPreview.vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import confirm from '@renderer/components/confirmDialog'
import {
  isCurrentRendererWindowsPathPlatform,
  normalizeFilePathForComparison
} from '@shared/filePathComparison'
import {
  createIdleStemSnapshot,
  isRecord,
  parseLibraryStemSnapshot,
  resolveStemProfile,
  STEM_MODEL_BY_PROFILE,
  type LibraryStemStatusSnapshot,
  type StemId
} from './libraryStemSeparationHelpers'

const props = defineProps<{
  filePath: string
  songTitle?: string
  initialSnapshot?: unknown
}>()

const emit = defineEmits<{
  close: []
  minimize: [snapshot: LibraryStemStatusSnapshot]
}>()

const shell = useTemplateRef<HTMLElement>('shell')
const { dialogVisible, closing: transitionClosing, closeWithAnimation } = useDialogTransition(160)
useConfirmDialogPresence()
const starting = ref(false)
const closing = ref(false)
const isClosing = computed(() => closing.value || transitionClosing.value)
const confirmingClose = ref(false)
const exportingStem = ref<'all' | StemId | ''>('')
const exportMessage = ref('')
const exportError = ref(false)
type StemWaveformPreviewController = {
  pause: () => void
  togglePlayback?: () => void
}
const stemPreviewById = new Map<StemId, StemWaveformPreviewController>()
const stemWaveforms = ref<Partial<Record<StemId, number[]>>>({})
const loadingStemWaveforms = ref(false)
let stemWaveformRequest = 0
let statusRequestSeq = 0
let disposed = false
const selectedProfile = ref<StemProfile>('quality')
const {
  ultraModelInfo,
  ultraModelReady,
  modelDownloadBusy,
  refreshUltraModelInfo,
  handleUltraModelDownloadState
} = useDemucsUltraModel(selectedProfile)
const selectedModel = computed(() => STEM_MODEL_BY_PROFILE[selectedProfile.value])
const snapshot = ref<LibraryStemStatusSnapshot>(
  createIdleStemSnapshot(props.filePath, STEM_MODEL_BY_PROFILE.quality)
)

const normalizePathKey = (value: string) =>
  normalizeFilePathForComparison(value, isCurrentRendererWindowsPathPlatform())
const isCurrentSong = (value: string) =>
  normalizePathKey(value) === normalizePathKey(props.filePath)

const parseSnapshot = parseLibraryStemSnapshot
const initialSnapshot = parseSnapshot(props.initialSnapshot)
if (initialSnapshot && isCurrentSong(initialSnapshot.filePath)) {
  selectedProfile.value = resolveStemProfile(initialSnapshot.model)
  snapshot.value = initialSnapshot
}

const applySnapshot = (value: unknown) => {
  const parsed = parseSnapshot(value)
  if (!parsed || !isCurrentSong(parsed.filePath) || parsed.model !== selectedModel.value)
    return false
  const previous = snapshot.value
  if (previous.status === 'running') {
    if (parsed.status === 'pending') return true
    if (parsed.status === 'running') {
      const previousPercent = previous.percent
      const nextPercent = parsed.percent
      if (previousPercent !== null && (nextPercent === null || nextPercent < previousPercent)) {
        return true
      }
    }
  }
  snapshot.value = parsed
  return true
}

const isSeparating = computed(
  () => snapshot.value.status === 'pending' || snapshot.value.status === 'running'
)
const selectedProfileLabel = computed(() =>
  selectedProfile.value === 'ultra'
    ? t('stemSeparation.ultraProfile')
    : t('stemSeparation.qualityProfile')
)

const stemRows = computed(() => {
  const state = snapshot.value.status
  const resolveState = (filePath: string | null) => {
    if (state === 'ready' && filePath) return 'ready' as const
    if (state === 'failed') return 'failed' as const
    if (isSeparating.value) return 'processing' as const
    return 'waiting' as const
  }
  return [
    { id: 'vocal' as const, label: t('stemSeparation.vocal'), path: snapshot.value.vocalPath },
    { id: 'inst' as const, label: t('stemSeparation.inst'), path: snapshot.value.instPath },
    { id: 'bass' as const, label: t('stemSeparation.bass'), path: snapshot.value.bassPath },
    { id: 'drums' as const, label: t('stemSeparation.drums'), path: snapshot.value.drumsPath }
  ].map((stem) => ({ ...stem, state: resolveState(stem.path) }))
})

const hasReadyStems = computed(
  () => snapshot.value.status === 'ready' && stemRows.value.every((stem) => !!stem.path)
)
const progressPercent = computed(() =>
  Math.max(0, Math.min(100, Math.round(snapshot.value.percent || 0)))
)
const progressMetaText = computed(() => {
  const deviceText = snapshot.value.device
    ? t('stemSeparation.device', { device: snapshot.value.device })
    : ''
  const activityText =
    snapshot.value.status === 'running' && snapshot.value.activityConfirmedAt
      ? t('stemSeparation.stillProcessing')
      : ''
  return [deviceText, activityText].filter(Boolean).join(' · ')
})
const canStart = computed(
  () =>
    !starting.value &&
    !isClosing.value &&
    !isSeparating.value &&
    !modelDownloadBusy.value &&
    ultraModelReady.value
)
const statusText = computed(() => {
  switch (snapshot.value.status) {
    case 'pending':
      return t('stemSeparation.pending')
    case 'running':
      if (snapshot.value.stage === 'validating') return t('stemSeparation.validating')
      if (snapshot.value.stage === 'rendering') {
        const { stageCompleted, stageTotal } = snapshot.value
        if (stageCompleted !== null && stageTotal !== null) {
          return t('stemSeparation.rendering', { done: stageCompleted, total: stageTotal })
        }
      }
      if (snapshot.value.stage === 'saving') {
        const { stageCompleted, stageTotal } = snapshot.value
        if (stageCompleted !== null && stageTotal !== null) {
          return t('stemSeparation.saving', { done: stageCompleted, total: stageTotal })
        }
      }
      if (snapshot.value.stage === 'cleaning') {
        const { stageCompleted, stageTotal } = snapshot.value
        if (stageCompleted !== null && stageTotal !== null) {
          return t('stemSeparation.cleaning', { done: stageCompleted, total: stageTotal })
        }
      }
      return progressPercent.value >= 94
        ? t('stemSeparation.inferenceFinishing')
        : t('stemSeparation.running', { percent: progressPercent.value })
    case 'ready':
      return t('stemSeparation.ready')
    case 'failed':
      return snapshot.value.errorMessage || t('stemSeparation.failed')
    default:
      return selectedProfileLabel.value
  }
})
const primaryActionLabel = computed(() => {
  if (selectedProfile.value === 'ultra' && !ultraModelReady.value) {
    if (modelDownloadBusy.value) return t('stemSeparation.modelDownloading')
    return ultraModelInfo.value?.state.status === 'failed'
      ? t('stemSeparation.retryModelDownload')
      : t('stemSeparation.downloadUltraModel')
  }
  if (isSeparating.value) {
    return snapshot.value.status === 'pending'
      ? t('stemSeparation.pending')
      : t('stemSeparation.running')
  }
  if (hasReadyStems.value) return t('stemSeparation.exportAll')
  if (snapshot.value.status === 'failed') return t('stemSeparation.retry')
  return t('stemSeparation.start')
})
const primaryActionDisabled = computed(
  () =>
    isSeparating.value ||
    starting.value ||
    isClosing.value ||
    !!exportingStem.value ||
    modelDownloadBusy.value
)

const stemStateText = (state: 'waiting' | 'processing' | 'ready' | 'failed') =>
  t(`stemSeparation.stem${state.slice(0, 1).toUpperCase()}${state.slice(1)}`)

const previewUrl = (filePath: string | null) =>
  filePath ? `frkb-preview://local/?path=${encodeURIComponent(filePath)}` : ''

const parseStemWaveformPeaks = (value: unknown): number[] | null => {
  if (!isRecord(value) || !Array.isArray(value.peaks) || value.peaks.length < 8) return null
  const peaks = value.peaks
    .map((item) => Number(item))
    .filter((item) => Number.isFinite(item))
    .map((item) => Math.max(0, Math.min(1, item)))
  return peaks.length >= 8 ? peaks : null
}

const loadStemWaveforms = async () => {
  if (!hasReadyStems.value) {
    stemWaveformRequest += 1
    loadingStemWaveforms.value = false
    stemWaveforms.value = {}
    return
  }
  const request = stemWaveformRequest + 1
  stemWaveformRequest = request
  loadingStemWaveforms.value = true
  try {
    const response = await window.electron.ipcRenderer.invoke('library-stem:preview-waveforms', {
      filePath: props.filePath,
      model: selectedModel.value
    })
    if (request !== stemWaveformRequest || !isRecord(response) || !isRecord(response.stems)) return
    const next: Partial<Record<StemId, number[]>> = {}
    for (const stemId of ['vocal', 'inst', 'bass', 'drums'] as const) {
      const peaks = parseStemWaveformPeaks(response.stems[stemId])
      if (peaks) next[stemId] = peaks
    }
    stemWaveforms.value = next
  } catch {
    if (request === stemWaveformRequest) stemWaveforms.value = {}
  } finally {
    if (request === stemWaveformRequest) loadingStemWaveforms.value = false
  }
}

const refreshStatus = async () => {
  const reqSeq = ++statusRequestSeq
  const model = selectedModel.value
  try {
    const next = await window.electron.ipcRenderer.invoke('library-stem:get-status', {
      filePath: props.filePath,
      model
    })
    if (disposed || reqSeq !== statusRequestSeq || model !== selectedModel.value) return
    applySnapshot(next)
  } catch (error) {
    if (disposed || reqSeq !== statusRequestSeq || model !== selectedModel.value) return
    snapshot.value = {
      ...snapshot.value,
      status: 'failed',
      errorMessage: error instanceof Error ? error.message : t('common.unknownError')
    }
  }
}

const startSeparation = async () => {
  if (!canStart.value) return
  starting.value = true
  exportMessage.value = ''
  exportError.value = false
  try {
    const next = await window.electron.ipcRenderer.invoke('library-stem:start', {
      filePath: props.filePath,
      model: selectedModel.value
    })
    if (disposed) return
    applySnapshot(next)
  } catch (error) {
    if (disposed) return
    snapshot.value = {
      ...snapshot.value,
      status: 'failed',
      errorMessage: error instanceof Error ? error.message : t('common.unknownError')
    }
  } finally {
    starting.value = false
  }
}

const setStemPreviewRef = (stemId: StemId, value: unknown) => {
  if (isRecord(value) && typeof value.pause === 'function') {
    const pause = value.pause
    const togglePlayback =
      typeof value.togglePlayback === 'function'
        ? () => (value.togglePlayback as () => void)()
        : undefined
    stemPreviewById.set(stemId, { pause: () => pause(), togglePlayback })
  } else {
    stemPreviewById.delete(stemId)
  }
}

const handlePreviewPlay = (stemId: StemId) => {
  for (const [otherStemId, preview] of stemPreviewById.entries()) {
    if (otherStemId !== stemId) preview.pause()
  }
}

const exportStems = async (stem: 'all' | StemId) => {
  if (!hasReadyStems.value || exportingStem.value || isSeparating.value || isClosing.value) return
  exportingStem.value = stem
  exportMessage.value = ''
  exportError.value = false
  try {
    const result = await window.electron.ipcRenderer.invoke('library-stem:export', {
      filePath: props.filePath,
      model: selectedModel.value,
      stem
    })
    if (disposed) return
    const exportedPaths =
      isRecord(result) && Array.isArray(result.exportedPaths) ? result.exportedPaths : []
    if (exportedPaths.length > 0) {
      exportMessage.value = t('stemSeparation.exported', { count: exportedPaths.length })
    }
  } catch (error) {
    if (disposed) return
    const message = error instanceof Error ? error.message : t('common.unknownError')
    exportError.value = true
    exportMessage.value = t('stemSeparation.exportFailed', { message })
  } finally {
    exportingStem.value = ''
  }
}

const runPrimaryAction = async () => {
  if (primaryActionDisabled.value) return
  if (selectedProfile.value === 'ultra' && !ultraModelReady.value) {
    await openUltraModelDownloadDialog()
    return
  }
  if (hasReadyStems.value) {
    await exportStems('all')
    return
  }
  await startSeparation()
}

const openUltraModelDownloadDialog = async () => {
  if (starting.value) return
  starting.value = true
  try {
    const { default: openDemucsUltraModelDownloadDialog } =
      await import('./demucsUltraModelDownloadDialog')
    await openDemucsUltraModelDownloadDialog({ initialInfo: ultraModelInfo.value })
  } finally {
    if (!disposed) {
      await Promise.all([refreshUltraModelInfo(), refreshStatus()])
    }
    starting.value = false
  }
}

const selectProfile = async (profile: StemProfile) => {
  if (
    profile === selectedProfile.value ||
    isSeparating.value ||
    starting.value ||
    isClosing.value ||
    Boolean(exportingStem.value)
  )
    return
  selectedProfile.value = profile
  stemWaveformRequest += 1
  loadingStemWaveforms.value = false
  stemWaveforms.value = {}
  for (const preview of stemPreviewById.values()) preview.pause()
  snapshot.value = createIdleStemSnapshot(props.filePath, selectedModel.value)
  if (profile === 'ultra') {
    const statusTask = refreshStatus()
    if (ultraModelInfo.value === null) {
      starting.value = true
      try {
        await refreshUltraModelInfo()
      } finally {
        starting.value = false
      }
      if (disposed || selectedProfile.value !== 'ultra') return
    }
    if (!ultraModelReady.value) await openUltraModelDownloadDialog()
    await statusTask
    return
  }
  await Promise.all([refreshStatus(), refreshUltraModelInfo()])
}

const closeDialog = async () => {
  if (isClosing.value || confirmingClose.value || starting.value || Boolean(exportingStem.value))
    return
  if (isSeparating.value) {
    confirmingClose.value = true
    let result: string
    try {
      result = await confirm({
        title: t('stemSeparation.cancelConfirmTitle'),
        content: [t('stemSeparation.cancelConfirmContent')],
        confirmText: t('stemSeparation.cancelConfirmAction'),
        cancelText: t('stemSeparation.cancelConfirmStay'),
        destructive: true
      })
    } finally {
      confirmingClose.value = false
    }
    if (result !== 'confirm' || disposed) return
    closing.value = true
    try {
      await window.electron.ipcRenderer.invoke('library-stem:cancel', {
        filePath: props.filePath,
        model: selectedModel.value
      })
    } catch (error) {
      closing.value = false
      if (!disposed) {
        snapshot.value = {
          ...snapshot.value,
          status: 'failed',
          errorMessage: error instanceof Error ? error.message : t('common.unknownError')
        }
      }
      return
    }
  }
  if (!disposed) closeWithAnimation(() => emit('close'))
}

const { titleId, keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, () => {
  void closeDialog()
})

const minimizeDialog = () => {
  if (!isSeparating.value || isClosing.value) return
  const minimizedSnapshot = { ...snapshot.value }
  closeWithAnimation(() => emit('minimize', minimizedSnapshot))
}

const handleStemStatusUpdated = (_event: unknown, payload: unknown) => {
  applySnapshot(payload)
}

const onProfileWheel = (event: WheelEvent) => {
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  void selectProfile(delta > 0 ? 'ultra' : 'quality')
}

const onWindowKeydown = (event: KeyboardEvent) => {
  if (
    !dialogVisible.value ||
    isClosing.value ||
    confirmingClose.value ||
    event.defaultPrevented ||
    event.isComposing ||
    event.keyCode === 229 ||
    hotkeys.getScope() !== titleId
  )
    return
  const mod = event.ctrlKey || event.metaKey
  if (mod && !event.altKey && !event.shiftKey && event.key === 'Enter') {
    if (!primaryActionDisabled.value) {
      event.preventDefault()
      void runPrimaryAction()
    }
    return
  }
  if (mod || event.altKey || event.shiftKey || event.repeat) return
  if (
    event.target instanceof Element &&
    event.target.closest('input, select, textarea, [contenteditable]')
  )
    return
  if (hasReadyStems.value && !starting.value && event.key >= '1' && event.key <= '4') {
    const stem = stemRows.value[Number(event.key) - 1]
    const controller = stem ? stemPreviewById.get(stem.id) : undefined
    if (controller?.togglePlayback) {
      event.preventDefault()
      controller.togglePlayback()
    }
    return
  }
  if (
    event.code === 'BracketLeft' ||
    event.code === 'BracketRight' ||
    event.key === '[' ||
    event.key === ']' ||
    event.code === 'KeyQ' ||
    event.code === 'KeyU'
  ) {
    event.preventDefault()
    const nextProfile: StemProfile =
      event.code === 'KeyQ' || event.code === 'BracketLeft' || event.key === '['
        ? 'quality'
        : 'ultra'
    void selectProfile(nextProfile)
  } else if (
    hasReadyStems.value &&
    !starting.value &&
    event.code === 'KeyE' &&
    !exportingStem.value &&
    !isSeparating.value
  ) {
    event.preventDefault()
    void exportStems('all')
  } else if (
    hasReadyStems.value &&
    !starting.value &&
    (event.code === 'Space' || event.key === ' ') &&
    !(event.target instanceof Element && event.target.closest('button'))
  ) {
    const firstReady = stemRows.value.find((s) => s.state === 'ready')
    const controller = firstReady ? stemPreviewById.get(firstReady.id) : undefined
    if (controller?.togglePlayback) {
      event.preventDefault()
      controller.togglePlayback()
    }
  }
}

watch(
  () => stemRows.value.map((stem) => stem.path || '').join('\u0000'),
  () => void loadStemWaveforms()
)

onMounted(() => {
  window.electron.ipcRenderer.on('library-stem-status-updated', handleStemStatusUpdated)
  window.electron.ipcRenderer.on('demucs-model-download-state', handleUltraModelDownloadState)
  window.addEventListener('keydown', onWindowKeydown)
  void Promise.all([refreshStatus(), refreshUltraModelInfo()])
})

onUnmounted(() => {
  disposed = true
  window.removeEventListener('keydown', onWindowKeydown)
  window.electron.ipcRenderer.removeListener('library-stem-status-updated', handleStemStatusUpdated)
  window.electron.ipcRenderer.removeListener(
    'demucs-model-download-state',
    handleUltraModelDownloadState
  )
  stemWaveformRequest += 1
  for (const preview of stemPreviewById.values()) preview.pause()
  stemPreviewById.clear()
})
</script>

<template>
  <div
    class="dialog unselectable"
    :class="{ 'dialog-visible': dialogVisible }"
    @pointerdown.self.prevent="shell?.focus({ preventScroll: true })"
  >
    <div
      ref="shell"
      v-dialog-drag="'.dialog-title'"
      class="inner library-stem-dialog__inner"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      tabindex="-1"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc="handleEscape"
    >
      <div :id="titleId" class="dialog-title dialog-header">
        <span>{{ t('stemSeparation.dialogTitle') }}</span>
      </div>
      <div class="library-stem-dialog__body">
        <section class="library-stem-dialog__summary">
          <bubbleBoxTrigger
            tag="div"
            class="library-stem-dialog__song-title"
            :title="props.songTitle || t('tracks.unknownTrack')"
            only-when-overflow
          >
            {{ props.songTitle || t('tracks.unknownTrack') }}
          </bubbleBoxTrigger>
          <div
            class="library-stem-dialog__profile-picker"
            :aria-label="t('stemSeparation.profileLabel')"
            @wheel.prevent="onProfileWheel"
          >
            <button
              class="library-stem-dialog__profile-option"
              type="button"
              :class="{ 'is-selected': selectedProfile === 'quality' }"
              :disabled="isSeparating || starting || isClosing || Boolean(exportingStem)"
              @click="selectProfile('quality')"
            >
              {{ t('stemSeparation.qualityProfile') }}
            </button>
            <button
              class="library-stem-dialog__profile-option"
              type="button"
              :class="{ 'is-selected': selectedProfile === 'ultra' }"
              :disabled="isSeparating || starting || isClosing || Boolean(exportingStem)"
              @click="selectProfile('ultra')"
            >
              {{ t('stemSeparation.ultraProfile') }}
            </button>
          </div>
        </section>

        <section class="library-stem-dialog__progress-card" :class="`is-${snapshot.status}`">
          <div class="library-stem-dialog__progress-header" role="status">
            <bubbleBoxTrigger
              tag="span"
              class="library-stem-dialog__progress-status"
              :title="statusText"
            >
              {{ statusText }}
            </bubbleBoxTrigger>
            <span v-if="snapshot.status === 'running'" class="library-stem-dialog__progress-number">
              {{ progressPercent }}%
            </span>
          </div>
          <bubbleBoxTrigger
            tag="span"
            class="status-device"
            :class="{ 'is-hidden': !progressMetaText }"
            :title="progressMetaText"
          >
            {{ progressMetaText || '—' }}
          </bubbleBoxTrigger>
          <div
            class="library-stem-dialog__progress-track"
            :class="{
              'is-indeterminate': snapshot.status === 'pending',
              'is-complete': snapshot.status === 'ready'
            }"
          >
            <div
              class="library-stem-dialog__progress-fill"
              :style="{
                width:
                  snapshot.status === 'running'
                    ? `${progressPercent}%`
                    : snapshot.status === 'ready'
                      ? '100%'
                      : undefined
              }"
            />
          </div>
        </section>

        <section class="library-stem-dialog__stems">
          <div
            v-for="stem in stemRows"
            :key="stem.id"
            class="library-stem-dialog__stem-row"
            :class="`is-${stem.state}`"
          >
            <div class="library-stem-dialog__stem-meta">
              <div class="library-stem-dialog__stem-name">{{ stem.label }}</div>
              <div class="library-stem-dialog__stem-state">{{ stemStateText(stem.state) }}</div>
            </div>
            <div class="library-stem-dialog__preview-slot">
              <StemWaveformPreview
                v-if="stem.state === 'ready' && stem.path"
                :ref="(element) => setStemPreviewRef(stem.id, element)"
                class="library-stem-dialog__waveform"
                :src="previewUrl(stem.path)"
                :peaks="stemWaveforms[stem.id] || null"
                :loading="loadingStemWaveforms"
                :stem-label="stem.label"
                @play="handlePreviewPlay(stem.id)"
              />
              <div
                v-else
                class="library-stem-dialog__preview-placeholder"
                :class="{ 'is-processing': stem.state === 'processing' }"
                aria-hidden="true"
              />
            </div>
            <button
              class="button library-stem-dialog__button library-stem-dialog__export-one"
              type="button"
              :class="{ 'is-disabled': stem.state !== 'ready' || !!exportingStem || isClosing }"
              :disabled="stem.state !== 'ready' || !!exportingStem || isClosing"
              @click="exportStems(stem.id)"
            >
              {{ exportingStem === stem.id ? t('common.loading') : t('stemSeparation.exportOne') }}
            </button>
          </div>
        </section>
        <bubbleBoxTrigger
          tag="div"
          class="library-stem-dialog__export-message"
          :class="{ 'is-visible': exportMessage, 'is-error': exportError }"
          :role="exportError ? 'alert' : 'status'"
          :title="exportMessage"
          only-when-overflow
        >
          {{ exportMessage }}
        </bubbleBoxTrigger>
      </div>
      <div class="dialog-footer library-stem-dialog__footer">
        <button
          type="button"
          class="button library-stem-dialog__footer-button library-stem-dialog__footer-primary"
          :class="{ disabled: primaryActionDisabled }"
          :disabled="primaryActionDisabled"
          @click="runPrimaryAction"
        >
          {{ starting || exportingStem === 'all' ? t('common.loading') : primaryActionLabel }}
        </button>
        <button
          v-if="isSeparating && !isClosing"
          type="button"
          class="button library-stem-dialog__footer-button"
          @click="minimizeDialog"
        >
          {{ t('stemSeparation.minimize') }}
        </button>
        <button
          type="button"
          class="button library-stem-dialog__footer-button"
          :class="{ disabled: isClosing || starting || Boolean(exportingStem) }"
          :disabled="isClosing || starting || Boolean(exportingStem)"
          @click="closeDialog"
        >
          {{ closing ? t('common.loading') : t('common.close') }}
          <kbd v-if="!closing" aria-hidden="true">Esc</kbd>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss" src="./libraryStemSeparationDialog.scss"></style>
