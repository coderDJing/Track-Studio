import {
  ref,
  shallowRef,
  reactive,
  computed,
  nextTick,
  useTemplateRef,
  onMounted,
  onUnmounted
} from 'vue'
import { v4 as uuidV4 } from 'uuid'
import { metadataNumberFields as numberFields } from '@shared/trackMetadataEdit'
import {
  applyFilenamePrefill,
  buildMetadataChanges,
  createMetadataDraft,
  type FilenamePrefillSeed,
  type MetadataDraft
} from './metadataEditDraft'
import utils from '@renderer/utils/utils'
import { t } from '@renderer/utils/translate'
import confirm from '@renderer/components/confirmDialog'
import showMusicBrainzDialog, { MusicBrainzDialogInitialQuery } from '../musicBrainzDialog'
import showDiscogsDialog, { DiscogsDialogInitialQuery } from '../discogsDialog'
import type {
  ISongInfo,
  ITrackMetadataDetail,
  ITrackMetadataUpdatePayload,
  IMusicBrainzApplyPayload
} from 'src/types/globals'

const invalidFileNameRegex = /[<>:"/\\|?*\u0000-\u001F]/

interface DialogProps {
  filePath: string
  confirmCallback: (payload: {
    updatedSongInfo: ISongInfo
    detail: ITrackMetadataDetail
    oldFilePath: string
  }) => void
  cancelCallback: () => void
}

type CoverThumbResponse = {
  format: string
  data?: Uint8Array | { data: number[] }
  dataUrl?: string
}

type MetadataUpdateResponse = {
  success: boolean
  songInfo?: ISongInfo
  detail?: ITrackMetadataDetail
  renamedFrom?: string
  message?: string
  errorCode?: string
  errorDetail?: string
  libraryUpdateFailed?: boolean
}

const numberErrors = {
  trackNo: 'metadata.trackNumberError',
  trackTotal: 'metadata.trackTotalError',
  discNo: 'metadata.discNumberError',
  discTotal: 'metadata.discTotalError'
}

export function useEditMetadataDialog(props: DialogProps) {
  const uuid = uuidV4()

  const loading = ref(true)
  const loadError = ref('')
  const submitting = ref(false)
  const errorMessage = ref('')
  const needsReload = ref(false)
  const closing = ref(false)
  let active = true
  let loadGeneration = 0

  const currentFilePath = ref(props.filePath)
  const fileName = ref('')
  const originalFileName = ref('')
  const fileExtension = ref('')
  const fileNameError = ref('')

  const metadataDetail = ref<ITrackMetadataDetail | null>(null)
  const filenameSeed = ref<FilenamePrefillSeed>({ title: '', artist: '', trackNo: '' })
  const coverReader = shallowRef<FileReader | null>(null)
  const coverDataUrl = ref<string | null>(null)
  const originalCoverDataUrl = ref<string | null>(null)
  const form = reactive(createMetadataDraft())
  const initialDraft = ref<MetadataDraft | null>(null)

  const isWavFile = computed(() => fileExtension.value.toLowerCase() === '.wav')

  const fileInputRef = ref<HTMLInputElement | null>(null)
  const isRemoveDisabled = computed(() => !canEdit.value || !coverDataUrl.value)
  const showRestoreButton = computed(() => !!originalCoverDataUrl.value)
  const isRestoreDisabled = computed(
    () =>
      !canEdit.value ||
      !originalCoverDataUrl.value ||
      coverDataUrl.value === originalCoverDataUrl.value
  )

  const fileNameInput = useTemplateRef<HTMLInputElement>('fileNameInput')
  const musicBrainzDialogOpening = ref(false)
  const discogsDialogOpening = ref(false)
  const confirmDiscardOpen = ref(false)
  const appliedMusicBrainzData = ref(false)
  const subDialogOpening = computed(
    () => musicBrainzDialogOpening.value || discogsDialogOpening.value || confirmDiscardOpen.value
  )

  const canEdit = computed(
    () =>
      active &&
      !closing.value &&
      !loading.value &&
      !submitting.value &&
      !subDialogOpening.value &&
      !loadError.value &&
      !needsReload.value &&
      !!metadataDetail.value
  )

  const normalizeDraftNumber = (raw: string): number | null => {
    const trimmed = raw.trim()
    if (trimmed === '' || !/^\d+$/.test(trimmed)) return null
    const parsed = Number(trimmed)
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
  }

  const hasUserDraftEdits = computed(() => {
    if (!metadataDetail.value || !initialDraft.value) return false
    if (appliedMusicBrainzData.value) return true
    if (fileName.value.trim() !== originalFileName.value.trim()) return true
    if (!isWavFile.value && coverDataUrl.value !== originalCoverDataUrl.value) return true
    if (numberFields.some(invalidNumber)) return true
    return (Object.keys(initialDraft.value) as Array<keyof MetadataDraft>).some((key) => {
      const current = form[key]
      const initial = initialDraft.value?.[key] ?? ''
      if ((numberFields as readonly string[]).includes(key)) {
        return normalizeDraftNumber(current) !== normalizeDraftNumber(initial)
      }
      return current.trim() !== initial.trim()
    })
  })

  const changes = computed(() => {
    const detail = metadataDetail.value
    if (!detail) return {}
    const patch = buildMetadataChanges(detail, form)
    const trimmed = fileName.value.trim()
    if (fileName.value !== originalFileName.value && trimmed !== originalFileName.value) {
      patch.newBaseName = trimmed
    }
    if (!isWavFile.value && coverDataUrl.value !== originalCoverDataUrl.value) {
      if (coverDataUrl.value) patch.coverDataUrl = coverDataUrl.value
      else patch.dropCover = true
    }
    if (appliedMusicBrainzData.value) patch.markAsAutoFilled = true
    return patch
  })
  const hasChanges = computed(
    () => Object.keys(changes.value).length > 0 || numberFields.some(invalidNumber)
  )
  const canSave = computed(
    () => canEdit.value && !coverReader.value && !needsReload.value && hasChanges.value
  )
  const filenamePrefillActive = computed(
    () =>
      (!!filenameSeed.value.title && form.title === filenameSeed.value.title) ||
      (!!filenameSeed.value.artist && form.artist === filenameSeed.value.artist) ||
      (!!filenameSeed.value.trackNo && form.trackNo === filenameSeed.value.trackNo)
  )
  const filenameSearchPrefill = computed(
    () =>
      (!!filenameSeed.value.title && form.title.trim() === filenameSeed.value.title) ||
      (!!filenameSeed.value.artist && form.artist.trim() === filenameSeed.value.artist)
  )

  async function resolveCover(detail: ITrackMetadataDetail): Promise<string | null> {
    if (detail.cover?.dataUrl) return detail.cover.dataUrl
    // WAV 可能有同名的外部封面，只预览它，保存标签时不会把它嵌入音频。
    if (!/\.wav$/i.test(detail.filePath)) return null
    try {
      const thumb = (await window.electron.ipcRenderer.invoke(
        'getSongCoverThumb',
        detail.filePath,
        256,
        ''
      )) as CoverThumbResponse | null
      if (thumb?.dataUrl) return thumb.dataUrl
      const raw = thumb?.data
      if (!raw) return null
      const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw.data || [])
      let binary = ''
      for (const byte of bytes) binary += String.fromCharCode(byte)
      return `data:${thumb.format || 'image/jpeg'};base64,${window.btoa(binary)}`
    } catch {
      return null
    }
  }

  function cancelCoverRead() {
    const reader = coverReader.value
    coverReader.value = null
    reader?.abort()
  }

  function updateFileNameState(filePath: string, baseName?: string, extension?: string) {
    currentFilePath.value = filePath
    const normalized = filePath.replace(/\\/g, '/')
    const filePart = normalized.split('/').pop() || ''
    let nameWithoutExt = baseName
    let ext = extension
    if (!nameWithoutExt || !ext) {
      const dotIndex = filePart.lastIndexOf('.')
      if (!nameWithoutExt) {
        nameWithoutExt = dotIndex >= 0 ? filePart.slice(0, dotIndex) : filePart
      }
      if (!ext) {
        ext = dotIndex >= 0 ? filePart.slice(dotIndex) : ''
      }
    }
    originalFileName.value = nameWithoutExt || ''
    fileName.value = nameWithoutExt || ''
    fileExtension.value = ext || ''
    fileNameError.value = ''
  }

  function validateFileName(name: string): boolean {
    const trimmed = name.trim()
    if (trimmed === '') {
      fileNameError.value = t('metadata.fileNameRequired')
      return false
    }
    if (invalidFileNameRegex.test(trimmed)) {
      fileNameError.value = t('metadata.fileNameInvalid')
      return false
    }
    if (trimmed === '.' || trimmed === '..' || /[ .]$/.test(trimmed)) {
      fileNameError.value = t('metadata.fileNameInvalid')
      return false
    }
    fileNameError.value = ''
    return true
  }

  function onFileNameInput() {
    errorMessage.value = ''
    validateFileName(fileName.value)
  }

  function focusFileNameInput() {
    void nextTick(() => fileNameInput.value?.focus())
  }

  function buildMusicBrainzInitialQuery(): MusicBrainzDialogInitialQuery {
    const detail = metadataDetail.value
    return {
      title: form.title || undefined,
      artist: form.artist || undefined,
      album: form.album || undefined,
      durationSeconds: detail?.durationSeconds,
      isrc: form.isrc || undefined,
      prefilledFromFilename: filenameSearchPrefill.value
    }
  }

  function applyMusicBrainzPayload(payload: IMusicBrainzApplyPayload) {
    appliedMusicBrainzData.value = true
    if (payload.title !== undefined) form.title = payload.title
    if (payload.artist !== undefined) form.artist = payload.artist
    if (payload.album !== undefined) form.album = payload.album
    if (payload.albumArtist !== undefined) form.albumArtist = payload.albumArtist
    if (payload.year !== undefined) form.year = payload.year
    if (payload.genre !== undefined) form.genre = payload.genre
    if (payload.label !== undefined) form.label = payload.label
    if (payload.catalogNumber !== undefined) form.catalogNumber = payload.catalogNumber
    if (payload.isrc !== undefined) form.isrc = payload.isrc
    if (payload.trackNo !== undefined) {
      form.trackNo = payload.trackNo === null ? '' : String(payload.trackNo)
    }
    if (payload.trackTotal !== undefined) {
      form.trackTotal = payload.trackTotal === null ? '' : String(payload.trackTotal)
    }
    if (payload.discNo !== undefined) {
      form.discNo = payload.discNo === null ? '' : String(payload.discNo)
    }
    if (payload.discTotal !== undefined) {
      form.discTotal = payload.discTotal === null ? '' : String(payload.discTotal)
    }
    if (payload.coverDataUrl !== undefined) {
      cancelCoverRead()
      coverDataUrl.value = payload.coverDataUrl ?? null
    }
  }

  async function restoreTriggerFocus(trigger: Element | null) {
    await nextTick()
    if (active && !closing.value && trigger instanceof HTMLElement && trigger.isConnected) {
      trigger.focus({ preventScroll: true })
    }
  }

  async function onOpenMusicBrainzDialog() {
    if (!canEdit.value) return
    const trigger = document.activeElement
    musicBrainzDialogOpening.value = true
    try {
      const result = await showMusicBrainzDialog({
        filePath: currentFilePath.value,
        initialQuery: buildMusicBrainzInitialQuery()
      })
      if (active && !closing.value && result !== 'cancel') applyMusicBrainzPayload(result.payload)
    } catch {
      if (active && !closing.value) errorMessage.value = t('metadata.musicbrainzUnavailable')
    } finally {
      musicBrainzDialogOpening.value = false
      await restoreTriggerFocus(trigger)
    }
  }

  function buildDiscogsInitialQuery(): DiscogsDialogInitialQuery {
    return {
      title: form.title || undefined,
      artist: form.artist || undefined,
      album: form.album || undefined,
      year: form.year || undefined,
      label: form.label || undefined,
      catalogNumber: form.catalogNumber || undefined,
      prefilledFromFilename: filenameSearchPrefill.value
    }
  }

  async function onOpenDiscogsDialog() {
    if (!canEdit.value) return
    const trigger = document.activeElement
    discogsDialogOpening.value = true
    try {
      const result = await showDiscogsDialog({
        filePath: currentFilePath.value,
        initialQuery: buildDiscogsInitialQuery()
      })
      if (active && !closing.value && result !== 'cancel') applyMusicBrainzPayload(result.payload)
    } catch {
      if (active && !closing.value) errorMessage.value = t('metadata.discogsUnavailable')
    } finally {
      discogsDialogOpening.value = false
      await restoreTriggerFocus(trigger)
    }
  }

  async function loadMetadata() {
    if (!active || closing.value || submitting.value) return
    const generation = ++loadGeneration
    const isCurrent = () => active && !closing.value && generation === loadGeneration
    loading.value = true
    loadError.value = ''
    errorMessage.value = ''
    cancelCoverRead()
    try {
      const detail = (await window.electron.ipcRenderer.invoke(
        'audio:metadata:get',
        currentFilePath.value
      )) as ITrackMetadataDetail | null
      if (!isCurrent()) return
      if (!detail?.editRevision) {
        loadError.value = t('metadata.loadFailed')
        return
      }
      const cover = await resolveCover(detail)
      if (!isCurrent()) return
      metadataDetail.value = detail
      const prefill = applyFilenamePrefill(detail)
      filenameSeed.value = prefill.seed
      Object.assign(form, prefill.draft)
      initialDraft.value = { ...prefill.draft }
      updateFileNameState(detail.filePath, detail.fileName, detail.fileExtension)
      coverDataUrl.value = cover
      originalCoverDataUrl.value = cover
      appliedMusicBrainzData.value = false
      needsReload.value = false
      showNumberErrors.value = false
    } catch {
      if (isCurrent()) loadError.value = t('metadata.loadFailed')
    } finally {
      if (isCurrent()) loading.value = false
    }
  }

  function onFileButtonClick() {
    if (!canEdit.value || isWavFile.value || !fileInputRef.value) return
    fileInputRef.value.value = ''
    fileInputRef.value.click()
  }

  const showNumberErrors = ref(false)
  function invalidNumber(field: (typeof numberFields)[number]) {
    const value = form[field].trim()
    return (
      value !== '' &&
      (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) <= 0)
    )
  }

  function showSaveError(code?: string, message?: string, detail?: string) {
    if (code === 'INVALID_FILE_NAME' || code === 'FILE_NAME_EXISTS') {
      fileNameError.value = t(
        code === 'INVALID_FILE_NAME' ? 'metadata.fileNameInvalid' : 'metadata.fileNameExists'
      )
      focusFileNameInput()
    } else if (code === 'METADATA_FILE_CHANGED' || code === 'ENOENT') {
      needsReload.value = true
      errorMessage.value = t('metadata.fileChangedDuringEdit')
    } else if (code === 'METADATA_WRITE_BUSY') {
      errorMessage.value = t('metadata.writeInProgress')
    } else if (code === 'FFMPEG_METADATA_FAILED') {
      const reason = detail?.trim()
      errorMessage.value = reason
        ? t('metadata.ffmpegFailedWithReason', { reason })
        : t('metadata.ffmpegFailed')
    } else {
      errorMessage.value = t('metadata.saveFailed', {
        message: detail?.trim() || message?.trim() || t('common.error')
      })
    }
  }

  async function onConfirm() {
    const editRevision = metadataDetail.value?.editRevision
    if (!canSave.value || !editRevision) return
    errorMessage.value = ''
    fileNameError.value = ''
    if (changes.value.newBaseName !== undefined && !validateFileName(fileName.value)) {
      focusFileNameInput()
      return
    }

    showNumberErrors.value = true
    const invalidField = numberFields.find(invalidNumber)
    if (invalidField) {
      await nextTick()
      document.getElementById(`${uuid}-${invalidField}`)?.focus()
      return
    }

    const payload: ITrackMetadataUpdatePayload = {
      filePath: currentFilePath.value,
      editRevision: { ...editRevision },
      ...changes.value
    }
    submitting.value = true
    let response: MetadataUpdateResponse | undefined
    try {
      response = (await window.electron.ipcRenderer.invoke(
        'audio:metadata:update',
        payload
      )) as MetadataUpdateResponse
    } catch (error) {
      showSaveError(undefined, error instanceof Error ? error.message : String(error))
      return
    } finally {
      if (!response?.success || !response.songInfo || !response.detail) submitting.value = false
    }
    if (!response?.success || !response.songInfo || !response.detail) {
      showSaveError(
        response?.errorCode || response?.message,
        response?.message,
        response?.errorDetail
      )
      return
    }

    closing.value = true
    try {
      if (response.libraryUpdateFailed) {
        await confirm({
          title: t('metadata.dialogTitle'),
          content: [t('metadata.savedLibraryUpdateFailed')],
          confirmShow: false
        })
      }
    } finally {
      props.confirmCallback({
        updatedSongInfo: response.songInfo,
        detail: response.detail,
        oldFilePath: response.renamedFrom ?? payload.filePath
      })
    }
  }

  async function onCancel() {
    if (!active || closing.value || submitting.value || subDialogOpening.value) return
    if (hasUserDraftEdits.value) {
      const trigger = document.activeElement
      confirmDiscardOpen.value = true
      try {
        const result = await confirm({
          title: t('metadata.discardChangesTitle'),
          content: [t('metadata.discardChangesContent')],
          confirmText: t('metadata.discardChangesConfirm'),
          cancelText: t('metadata.keepEditing'),
          confirmOnEnter: false,
          destructive: true
        })
        if (result !== 'confirm' || !active || closing.value) return
      } finally {
        confirmDiscardOpen.value = false
        if (!closing.value) await restoreTriggerFocus(trigger)
      }
    }
    closing.value = true
    cancelCoverRead()
    props.cancelCallback()
  }

  function onRemoveCover() {
    if (isRemoveDisabled.value || isWavFile.value) return
    cancelCoverRead()
    errorMessage.value = ''
    coverDataUrl.value = null
  }

  function onRestoreCover() {
    if (isRestoreDisabled.value || isWavFile.value) return
    cancelCoverRead()
    errorMessage.value = ''
    coverDataUrl.value = originalCoverDataUrl.value
  }

  function onCoverSelected(event: Event) {
    if (!canEdit.value || isWavFile.value) return
    const file = (event.target as HTMLInputElement | null)?.files?.[0]
    if (!file) return
    cancelCoverRead()
    errorMessage.value = ''
    if (file.size > 5 * 1024 * 1024) {
      errorMessage.value = t('metadata.coverTooLarge')
      return
    }
    const reader = new FileReader()
    coverReader.value = reader
    const isCurrent = () => active && !closing.value && coverReader.value === reader
    const showInvalidCover = () => {
      if (!isCurrent()) return
      errorMessage.value = t('metadata.coverInvalid')
      coverReader.value = null
    }
    reader.onerror = showInvalidCover
    reader.onload = async () => {
      const result = reader.result
      if (typeof result !== 'string') return showInvalidCover()
      try {
        const image = new Image()
        image.src = result
        await image.decode()
        if (isCurrent()) coverDataUrl.value = result
      } catch {
        showInvalidCover()
      } finally {
        if (isCurrent()) coverReader.value = null
      }
    }
    reader.readAsDataURL(file)
  }

  onMounted(() => {
    updateFileNameState(props.filePath)
    void loadMetadata()
    utils.setHotkeysScpoe(uuid)
  })

  onUnmounted(() => {
    active = false
    cancelCoverRead()
    utils.delHotkeysScope(uuid)
  })

  return {
    formId: uuid,
    numberFields,
    numberErrors,
    invalidNumber,
    showNumberErrors,
    canSave,
    canEdit,
    filenamePrefillActive,
    needsReload,
    hasChanges,
    loading,
    loadError,
    submitting,
    errorMessage,
    currentFilePath,
    fileName,
    fileExtension,
    fileNameError,
    form,
    isWavFile,
    metadataDetail,
    coverDataUrl,
    fileInputRef,
    isRemoveDisabled,
    showRestoreButton,
    isRestoreDisabled,
    musicBrainzDialogOpening,
    subDialogOpening,
    onFileNameInput,
    onOpenMusicBrainzDialog,
    onOpenDiscogsDialog,
    discogsDialogOpening,
    loadMetadata,
    onFileButtonClick,
    onConfirm,
    onCancel,
    onRemoveCover,
    onRestoreCover,
    onCoverSelected
  }
}
