<script setup lang="ts">
import { requestAudioConversion } from '@renderer/utils/audioConvertActions'
import homePage from './pages/homePage.vue'
import MixtapeStudioPickerBar from './components/mixtape/MixtapeStudioPickerBar.vue'
import titleComponent from './components/titleComponent.vue'
import TitleBarAudioVisualizer from '@renderer/components/TitleBarAudioVisualizer.vue'
import { openNewSongsImport } from '@renderer/utils/newSongsImport'
import {
  focusSongFromGlobalSearch,
  type GlobalSongSearchTarget
} from '@renderer/utils/focusSongFromGlobalSearch'
import { useSongMetadataBatch } from '@renderer/composables/useSongMetadataBatch'
import { useRuntimeStore } from '@renderer/stores/runtime'
import bottomInfoArea from './pages/modules/bottomInfoArea.vue'
import manualAddSongFingerprintDialog from './components/manualAddSongFingerprintDialog.vue'
import globalSongSearchDialog from './components/globalSongSearchDialog.vue'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import hotkeys from 'hotkeys-js'
import utils from './utils/utils'
import {
  installSearchFocusShortcut,
  uninstallSearchFocusShortcut
} from './composables/useSearchFocus'
import exportSongFingerprintDialog from './components/exportSongFingerprintDialog.vue'
import importSongFingerprintDialog from './components/importSongFingerprintDialog.vue'
import confirm from '@renderer/components/confirmDialog'
import { t } from '@renderer/utils/translate'
import pkg from '../../../package.json'
import CloudSyncDialogs from './components/CloudSyncDialogs.vue'
import cloudSyncSummaryDialog from './components/cloudSyncSummaryDialog.vue'
import { useFileOpInterruptions } from './composables/useFileOpInterruptions'
import FileOpInterruptedDialog from './components/fileOpInterruptedDialog.vue'
import emitter from './utils/mitt'
import {
  PRODUCT_DISPLAY_NAME,
  GITHUB_REPO_URL,
  GITHUB_PAGES_URL,
  GITHUB_THIRD_PARTY_NOTICES_URL
} from '@shared/productBrand'
import { createClickThroughGuard } from '@renderer/utils/clickThroughGuard'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import HorizontalBrowseDeckArea from '@renderer/components/HorizontalBrowseDeckArea.vue'
import DownloadTasksOverlay from '@renderer/components/DownloadTasksOverlay.vue'
import SongCartOverlay from '@renderer/components/songCart/SongCartOverlay.vue'
import { ensureOptionalComponentStatesLoaded } from '@renderer/composables/useOptionalComponentDownloads'
import LibraryMergeDialog from '@renderer/components/LibraryMergeDialog.vue'
import { startLibraryRelocateFromMenu } from '@renderer/utils/libraryRelocateActions'
import { useAnalysisRuntimeDownload } from '@renderer/composables/useAnalysisRuntimeDownload'
import settingDialog from '@renderer/components/settingDialog.vue'
import type { SettingId, SettingsPageId } from '@renderer/components/settingDialog/settingsCatalog'
import settingIconAsset from '@renderer/assets/setting.svg?asset'
import WindowVolumeDial from '@renderer/components/WindowVolumeDial.vue'
import HorizontalBrowseMasterMeter from '@renderer/components/HorizontalBrowseMasterMeter.vue'
import { horizontalBrowseMasterMeter } from '@renderer/composables/horizontalBrowse/horizontalBrowseMasterMeterBridge'
import TopToolbarRecordingButton from '@renderer/components/TopToolbarRecordingButton.vue'
import TopToolbarDeckToggle from '@renderer/components/TopToolbarDeckToggle.vue'
import {
  MAIN_WINDOW_VOLUME_CHANGED_EVENT,
  MAIN_WINDOW_VOLUME_SET_EVENT,
  MAIN_WINDOW_VOLUME_STORAGE_KEY,
  clampVolumeValue,
  readWindowVolume,
  writeWindowVolume
} from '@renderer/utils/windowVolume'
import { formatWindowTitle } from '@renderer/utils/windowTitle'
import { useMainWindowBrowseModeState } from '@renderer/composables/useMainWindowBrowseModeState'
import { useDevSongListTrace } from '@renderer/composables/useDevSongListTrace'
import { useSetLibrarySyncEvents } from '@renderer/composables/useSetLibrarySyncEvents'
import { useCloudSyncEvents } from '@renderer/composables/useCloudSyncEvents'
import { useCuratedLibrarySyncEvents } from '@renderer/composables/useCuratedLibrarySyncEvents'
import { useUserGuide } from '@renderer/composables/useUserGuide'
import UserGuideIdentityOverlay from '@renderer/components/userGuide/UserGuideIdentityOverlay.vue'
import UserGuideCard from '@renderer/components/userGuide/UserGuideCard.vue'
import LibrarySetupOverlay from '@renderer/components/librarySetup/LibrarySetupOverlay.vue'
import type { MainWindowBrowseMode } from '@renderer/utils/mainWindowPlaybackHandoff'
import {
  handleSongsRemovedForGlobalSearchUpdate,
  markGlobalSongSearchDirty,
  type SongsRemovedPayload
} from '@renderer/utils/globalSongSearchEvents'
import { createLayoutConfigReadHandler } from '@renderer/utils/appRuntimeStateGuards'
import { useMainWindowLibraryEvents } from '@renderer/composables/useMainWindowLibraryEvents'
import { bindNeteaseCatalogUpdates, prefetchNeteaseStatus } from '@renderer/utils/neteaseActions'
import { stopWindowAudio } from '@renderer/utils/windowAudioCleanup'

const LIBRARY_SETUP_ALLOWED_DIALOGS = new Set([
  'menu.about',
  'menu.thirdPartyNotices',
  'menu.visitGithub',
  'menu.visitWebsite',
  'menu.checkUpdate',
  'menu.whatsNew'
])
const runtime = useRuntimeStore()
useSongMetadataBatch()
const contextMenuClickThroughGuard = createClickThroughGuard()
const CONTEXT_MENU_SELECTOR = '[data-frkb-context-menu="true"]'
const handleLayoutConfigReaded = createLayoutConfigReadHandler(runtime)
const mainWindowTitleText = computed(() =>
  formatWindowTitle(`${PRODUCT_DISPLAY_NAME} - ${t('app.name')}`)
)
watch(
  mainWindowTitleText,
  (title) => {
    document.title = title
  },
  { immediate: true }
)
window.electron.ipcRenderer.on('layoutConfigReaded', handleLayoutConfigReaded)
const activeDialog = ref('')
let searchPane = runtime.songsAreaPanels.activePane
const settingsInitialPage = ref<SettingsPageId | undefined>(undefined)
const settingsInitialSettingId = ref<SettingId | undefined>(undefined)
const libraryMergeDialogVisible = ref(false)
const curatedLibraryMergeDialogVisible = ref(false)
const openLibraryMergeDialog = () => {
  libraryMergeDialogVisible.value = true
}
const openCuratedLibraryMergeDialog = () => {
  curatedLibraryMergeDialogVisible.value = true
}
const openLibraryRelocateDialog = () => {
  void startLibraryRelocateFromMenu()
}
const {
  current: interruptedFileOp,
  enqueue: handleFileOpInterrupted,
  decide: sendFileOpControl
} = useFileOpInterruptions((batchId, action) =>
  window.electron.ipcRenderer.send('file-op-control', { batchId, action })
)
let songSearchWarmupTimer: ReturnType<typeof setTimeout> | null = null
const CTRL_DOUBLE_TAP_MS = 260
const mainWindowTopGapHeight = 41
const mainWindowBrowseModeMenuOpen = ref(false)
const decksCollapsed = ref(false)
const mainWindowBrowseModeMenuRef = ref<HTMLElement | null>(null)
const mainWindowBrowseModeOptions = [
  { value: 'browser', labelKey: 'modeSwitcher.browser', menuKey: 'menu.fullBrowseMode' },
  {
    value: 'horizontal',
    labelKey: 'modeSwitcher.horizontal',
    menuKey: 'menu.horizontalBrowseMode'
  },
  { value: 'edit', labelKey: 'modeSwitcher.edit', menuKey: 'menu.editBrowseMode' }
] as const
const showHorizontalModeShell = computed(() => runtime.mainWindowBrowseMode !== 'browser')
const horizontalModeShellViewMode = computed(() =>
  runtime.mainWindowBrowseMode === 'edit' ? 'edit' : 'dual'
)
const mainWindowTopGapStyle = computed(() => ({
  height: `${mainWindowTopGapHeight}px`,
  flex: `0 0 ${mainWindowTopGapHeight}px`,
  backgroundColor: 'var(--bg-chrome)',
  borderBottom: '1px solid var(--border)',
  boxSizing: 'border-box' as const,
  position: 'relative' as const,
  overflow: 'visible' as const,
  zIndex: 'var(--z-app-toolbar)'
}))
const topToolbarSettingIconStyle = computed(() => ({
  '--top-toolbar-setting-icon-mask': `url("${settingIconAsset}")`
}))
const mainWindowVolume = ref(readWindowVolume(MAIN_WINDOW_VOLUME_STORAGE_KEY))
const formatCurrentTime = () => {
  const now = new Date()
  const hours = now.getHours().toString().padStart(2, '0')
  const minutes = now.getMinutes().toString().padStart(2, '0')
  return `${hours}:${minutes}`
}
const currentTime = ref(formatCurrentTime())
let currentTimeTimer: ReturnType<typeof setInterval> | null = null
const currentMainWindowBrowseModeLabel = computed(() => {
  const currentMode =
    mainWindowBrowseModeOptions.find((item) => item.value === runtime.mainWindowBrowseMode) ||
    mainWindowBrowseModeOptions[0]
  return t(currentMode.labelKey)
})
const {
  refreshAnalysisRuntimeStatus,
  isCheckingHorizontalModeRuntime,
  promptAnalysisRuntimeDownload,
  ensureAnalysisRuntimeForHorizontalMode,
  handleAnalysisRuntimeDownloadState
} = useAnalysisRuntimeDownload({
  runtime,
  t,
  confirmDialog: confirm
})
const { switchMainWindowBrowseMode, isDeckModeSwitchPending } = useMainWindowBrowseModeState(
  runtime,
  ensureAnalysisRuntimeForHorizontalMode
)
const isCheckingBrowseMode = computed(
  () => isDeckModeSwitchPending.value && isCheckingHorizontalModeRuntime.value
)
const mainWindowBrowseModeButtonLabel = computed(() =>
  isCheckingBrowseMode.value
    ? t('modeSwitcher.checkingRuntime')
    : currentMainWindowBrowseModeLabel.value
)
const {
  identityVisible: userGuideIdentityVisible,
  activeStep: userGuideActiveStep,
  activeBeat: userGuideActiveBeat,
  beatNumber: userGuideBeatNumber,
  beatCount: userGuideBeatCount,
  hasNextBeat: userGuideHasNextBeat,
  isRekordboxUser: userGuideIsRekordboxUser,
  chooseIdentity: chooseUserGuideIdentity,
  dismissActiveStep: dismissUserGuideStep,
  goNextBeat: goNextUserGuideBeat,
  beginUserGuide,
  waitForIdentity: waitForUserGuideIdentity
} = useUserGuide()

type MixtapeItemsRemovedPayload = {
  playlistId?: string
  itemIds?: string[]
  removedPaths?: string[]
}
let ctrlTapAt = 0
let ctrlDown = false
let ctrlComboDirty = false

const isEditableElement = (target: EventTarget | null) => {
  const element = target as HTMLElement | null
  if (!element) return false
  const tagName = element.tagName?.toLowerCase() || ''
  if (tagName === 'input' || tagName === 'textarea' || tagName === 'select') return true
  return Boolean(element.closest('[contenteditable="true"]'))
}

const handleCtrlDoubleTapKeyDown = (event: KeyboardEvent) => {
  if (event.key === 'Control') {
    if (event.repeat) return
    ctrlDown = true
    ctrlComboDirty = false
    return
  }
  if (ctrlDown) {
    ctrlComboDirty = true
  }
}

const handleCtrlDoubleTapKeyUp = (event: KeyboardEvent) => {
  if (event.key !== 'Control') return
  if (!ctrlDown) return
  ctrlDown = false
  if (ctrlComboDirty) {
    ctrlTapAt = 0
    ctrlComboDirty = false
    return
  }
  if (runtime.librarySetupActive) {
    ctrlTapAt = 0
    return
  }
  if (isEditableElement(event.target) || runtime.confirmShow) {
    ctrlTapAt = 0
    ctrlComboDirty = false
    return
  }
  const now = Date.now()
  if (now - ctrlTapAt <= CTRL_DOUBLE_TAP_MS) {
    ctrlTapAt = 0
    void openDialog('menu.globalSongSearch')
  } else {
    ctrlTapAt = now
  }
  ctrlComboDirty = false
}

const handleSongsRemovedForGlobalSearch = (payload: SongsRemovedPayload | null) => {
  handleSongsRemovedForGlobalSearchUpdate(runtime, payload)
}
const handleMixtapeRosterChanged = (_event: unknown, playlistId: string) => {
  if (playlistId) emitter.emit('playlistContentChanged', { uuids: [playlistId] })
}
const handleMixtapeItemsRemoved = (_e: unknown, payload: MixtapeItemsRemovedPayload | null) => {
  const playlistId = typeof payload?.playlistId === 'string' ? payload.playlistId.trim() : ''
  const itemIds = Array.isArray(payload?.itemIds) ? payload.itemIds : []
  const removedPaths = Array.isArray(payload?.removedPaths) ? payload.removedPaths : []
  if (!playlistId || (!itemIds.length && !removedPaths.length)) return
  emitter.emit('playlistContentChanged', { uuids: [playlistId] })
  emitter.emit('songsRemoved', {
    listUUID: playlistId,
    itemIds,
    paths: removedPaths
  })
}

const handleMetadataBatchUpdatedForGlobalSearch = () => {
  markGlobalSongSearchDirty('metadata-batch-updated')
}

const handleSongMetadataUpdatedForGlobalSearch = () => {
  markGlobalSongSearchDirty('song-metadata-updated')
}

const {
  startDevSongListTrace,
  stopDevSongListTrace,
  handleDevSongListTraceState,
  handleDevSongListTraceExported,
  handleDevSongListTraceError
} = useDevSongListTrace()

let isExitCloudSyncConfirmOpen = false
let isExitProgressingConfirmOpen = false
const requestMainWindowClose = async () => {
  if (runtime.isProgressing === true) {
    if (isExitProgressingConfirmOpen) return
    isExitProgressingConfirmOpen = true
    try {
      const result = await confirm({
        title: t('common.exit'),
        content: [t('import.exitWhileTask'), t('import.exitWhileTaskDetail')],
        confirmText: t('import.exitAndAbandonTask'),
        cancelText: t('common.cancel'),
        innerHeight: 240
      })
      if (result !== 'confirm') return
    } finally {
      isExitProgressingConfirmOpen = false
    }
  }

  if (runtime.cloudSync.syncing) {
    if (isExitCloudSyncConfirmOpen) return
    isExitCloudSyncConfirmOpen = true
    const confirmExitDuringCommit = () =>
      confirm({
        title: t('common.exit'),
        content: [t('cloudSync.exitWhileCommitting')],
        confirmText: t('common.exit'),
        cancelText: t('common.cancel')
      })
    try {
      if (runtime.cloudSync.cancelable) {
        const result = await confirm({
          title: t('common.exit'),
          content: [t('cloudSync.exitWhileSyncing'), t('cloudSync.exitWhileSyncingDetail')],
          confirmText: t('cloudSync.exitAndCancelSync'),
          cancelText: t('common.cancel'),
          innerHeight: 240
        })
        if (result !== 'confirm') return
        const accepted = await window.electron.ipcRenderer
          .invoke('cloudSync/cancel')
          .catch(() => false)
        if (
          !accepted &&
          runtime.cloudSync.syncing &&
          (await confirmExitDuringCommit()) !== 'confirm'
        ) {
          return
        }
      } else if ((await confirmExitDuringCommit()) !== 'confirm') {
        return
      }
    } finally {
      isExitCloudSyncConfirmOpen = false
    }
  }

  try {
    const curatedRunning = await window.electron.ipcRenderer.invoke('curatedLibrarySync/isRunning')
    if (curatedRunning) {
      const result = await confirm({
        title: t('common.exit'),
        content: [t('cloudSync.exitWhileSyncing'), t('cloudSync.exitWhileSyncingDetail')],
        confirmText: t('cloudSync.exitAndCancelSync'),
        cancelText: t('common.cancel'),
        innerHeight: 240
      })
      if (result !== 'confirm') return
      await window.electron.ipcRenderer.invoke('curatedLibrarySync/cancel')
    }
  } catch {}

  window.electron.ipcRenderer.send('toggle-close')
}

const openDialog = async (item: string) => {
  if (item === '关于') item = 'menu.about'
  if (item === '第三方许可') item = 'menu.thirdPartyNotices'
  if (runtime.librarySetupActive && !LIBRARY_SETUP_ALLOWED_DIALOGS.has(item)) return
  if (item === '访问 GitHub') item = 'menu.visitGithub'
  if (item === '访问官网') item = 'menu.visitWebsite'
  if (item === '检查更新') item = 'menu.checkUpdate'
  if (item === '更新日志') item = 'menu.whatsNew'
  if (item === '退出') item = 'menu.exit'
  if (item === '云同步设置') item = 'cloudSync.settings'
  if (item === '同步曲目指纹库') item = 'cloudSync.syncFingerprints'
  if (item === '同步指纹库与精选表演者') item = 'cloudSync.syncFingerprints'
  if (item === '同步指纹库与精选艺人') item = 'cloudSync.syncFingerprints'
  if (item === '同步精选库') item = 'cloudSync.syncCuratedLibrary'
  if (item === '手动添加曲目指纹') item = 'fingerprints.manualAdd'
  if (item === '导出曲目指纹库文件') item = 'fingerprints.exportDatabase'
  if (item === '导出指纹库文件') item = 'fingerprints.exportDatabase'
  if (item === '导入曲目指纹库文件') item = 'fingerprints.importDatabase'
  if (item === '导入指纹库文件') item = 'fingerprints.importDatabase'
  if (item === '全局搜歌') item = 'menu.globalSongSearch'

  const browseMode = mainWindowBrowseModeOptions.find((option) => option.menuKey === item)
  if (browseMode) {
    await switchMainWindowBrowseMode(browseMode.value)
    return
  }
  if (item === 'menu.downloadAnalysisRuntime') {
    await promptAnalysisRuntimeDownload('help')
    return
  }
  if (item === 'mixtape.openLegacyProject') {
    await confirm({
      title: t('mixtape.legacyProjectTitle'),
      content: [t('mixtape.legacyProjectMessage')],
      confirmShow: false
    })
    return
  }
  if (item === 'menu.about') {
    const version = String(pkg.version || '')
    const isPrerelease = version.includes('-')
    const content: string[] = []
    content.push(t('update.currentVersion') + ' ' + version)
    if (isPrerelease) content.push(t('about.prereleaseHint'))
    content.push(t('about.author'))
    content.push(t('about.contact', { email: 'jinlingwuyanzu@qq.com' }))
    content.push(t('about.thirdPartyNoticesHint'))
    await confirm({
      title: t('menu.about'),
      content,
      confirmShow: false,
      canCopyText: true,
      innerHeight: 320
    })
  }
  if (item === 'menu.thirdPartyNotices') {
    window.electron.ipcRenderer.send('openLocalBrowser', GITHUB_THIRD_PARTY_NOTICES_URL)
    return
  }
  if (item === 'menu.visitGithub') {
    window.electron.ipcRenderer.send('openLocalBrowser', GITHUB_REPO_URL)
  }
  if (item === 'menu.visitWebsite') {
    window.electron.ipcRenderer.send('openLocalBrowser', GITHUB_PAGES_URL)
  }
  if (item === 'menu.checkUpdate') {
    window.electron.ipcRenderer.send('checkForUpdates')
    return
  }
  if (item === 'menu.whatsNew') {
    window.electron.ipcRenderer.send('showWhatsNew')
    return
  }
  if (item === 'menu.globalSongSearch') {
    searchPane = runtime.songsAreaPanels.activePane
    activeDialog.value = 'search.globalSong'
    await nextTick()
    return
  }
  if (item === 'menu.formatConversionTool') {
    const { default: openConvertDialog } = await import('@renderer/components/audioConvertDialog')
    const dialogResult = await openConvertDialog({ standaloneMode: true })
    if (
      dialogResult &&
      dialogResult !== 'cancel' &&
      'files' in dialogResult &&
      'options' in dialogResult
    ) {
      await requestAudioConversion({ files: dialogResult.files, options: dialogResult.options })
    }
    return
  }
  if (item === 'menu.startSongListTrace') {
    await startDevSongListTrace()
    return
  }
  if (item === 'menu.stopSongListTrace') {
    await stopDevSongListTrace()
    return
  }
  if (item === 'menu.exit') {
    await requestMainWindowClose()
    return
  }
  if (item === 'cloudSync.settings') {
    activeDialog.value = item
    return
  }
  if (item === 'cloudSync.syncFingerprints') {
    activeDialog.value = item
    return
  }
  if (item === 'cloudSync.syncCuratedLibrary') {
    activeDialog.value = item
    return
  }
  activeDialog.value = item
}

const handleGlobalSongSearchLocate = async (item: GlobalSongSearchTarget) => {
  activeDialog.value = ''
  await focusSongFromGlobalSearch(runtime, searchPane, item, false)
}

const handleGlobalSongSearchPlay = async (item: GlobalSongSearchTarget) => {
  activeDialog.value = ''
  await focusSongFromGlobalSearch(runtime, searchPane, item, true)
}

const closeMainWindowBrowseModeMenu = (restoreFocus = false) => {
  if (!mainWindowBrowseModeMenuOpen.value) return
  if (restoreFocus)
    mainWindowBrowseModeMenuRef.value
      ?.querySelector<HTMLButtonElement>('.topToolbarModeButton')
      ?.focus()
  mainWindowBrowseModeMenuOpen.value = false
}

const openMainWindowBrowseModeMenu = async () => {
  if (runtime.librarySetupActive) return
  mainWindowBrowseModeMenuOpen.value = true
  await nextTick()
  mainWindowBrowseModeMenuRef.value
    ?.querySelector<HTMLButtonElement>('[aria-checked="true"]')
    ?.focus()
}

const toggleMainWindowBrowseModeMenu = () => {
  if (mainWindowBrowseModeMenuOpen.value) closeMainWindowBrowseModeMenu(true)
  else void openMainWindowBrowseModeMenu()
}

const moveBrowseModeFocus = (step: number) => {
  const items = Array.from(
    mainWindowBrowseModeMenuRef.value?.querySelectorAll<HTMLButtonElement>(
      '[role="menuitemradio"]'
    ) || []
  )
  if (!items.length) return
  const index = items.findIndex((item) => item === document.activeElement)
  items[(index + step + items.length) % items.length].focus()
}

const selectMainWindowBrowseMode = async (mode: MainWindowBrowseMode) => {
  closeMainWindowBrowseModeMenu(true)
  await switchMainWindowBrowseMode(mode)
}

type SettingsDialogTarget = {
  page?: SettingsPageId
  settingId?: SettingId
}

const openSettingsDialog = (target?: SettingsDialogTarget) => {
  if (runtime.librarySetupActive) return
  settingsInitialPage.value = target?.page
  settingsInitialSettingId.value = target?.settingId
  activeDialog.value = 'settings'
}

const handleOpenSettingsRequest = (payload: unknown) => {
  if (
    payload &&
    typeof payload === 'object' &&
    'settingId' in payload &&
    (payload as { settingId?: unknown }).settingId === 'acoustIdUserKey'
  ) {
    openSettingsDialog({ page: 'integrations', settingId: 'acoustIdUserKey' })
    return
  }
  openSettingsDialog()
}

const closeSettingsDialog = () => {
  activeDialog.value = ''
  settingsInitialPage.value = undefined
  settingsInitialSettingId.value = undefined
}

const handleMainWindowVolumeChange = (value: number) => {
  const nextVolume = writeWindowVolume(MAIN_WINDOW_VOLUME_STORAGE_KEY, value)
  mainWindowVolume.value = nextVolume
  emitter.emit(MAIN_WINDOW_VOLUME_SET_EVENT, nextVolume)
}

const handleMainWindowVolumeSync = (value: unknown) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return
  mainWindowVolume.value = clampVolumeValue(value)
}

const documentHandleClick = () => {
  runtime.activeMenuUUID = ''
}
document.addEventListener('click', documentHandleClick)
document.addEventListener('contextmenu', documentHandleClick)

const handleMainWindowBrowseModeMenuPointerDown = (event: PointerEvent) => {
  if (!mainWindowBrowseModeMenuOpen.value) return
  const target = event.target as Node | null
  if (
    !mainWindowBrowseModeMenuRef.value ||
    (target && mainWindowBrowseModeMenuRef.value.contains(target))
  )
    return
  closeMainWindowBrowseModeMenu()
}

const hasOpenContextMenu = () => {
  return !!document.querySelector(CONTEXT_MENU_SELECTOR)
}

const isInsideContextMenu = (target: EventTarget | null) => {
  const element = target as Element | null
  if (!element) return false
  return !!element.closest(CONTEXT_MENU_SELECTOR)
}

const handleContextMenuPointerDownCapture = (event: PointerEvent) => {
  if (event.button !== 0) return
  if (!hasOpenContextMenu()) return
  if (isInsideContextMenu(event.target)) return
  contextMenuClickThroughGuard.markFromPointer(event)
  event.preventDefault()
  event.stopPropagation()
}

const handleContextMenuClickCapture = (event: MouseEvent) => {
  contextMenuClickThroughGuard.suppressClickIfNeeded(event)
}

const handleBeforeUnload = () => {
  stopWindowAudio()
}

const { handleLibraryTreeUpdated, handleExternalOpenImported } = useMainWindowLibraryEvents(runtime)

bindNeteaseCatalogUpdates()
prefetchNeteaseStatus()

// IPC 监听器处理函数
const handleOpenDialogFromTray = async (_e: unknown, key: string) => {
  await openDialog(key)
}
const handleOpenGlobalSongSearch = async () => {
  if (runtime.librarySetupActive) return
  await openDialog('menu.globalSongSearch')
}
const handleTrayAction = async (_e: unknown, action: string) => {
  if (runtime.librarySetupActive && action !== 'exit') return
  if (action === 'import-new-filter') {
    await openNewSongsImport('FilterLibrary')
    return
  }
  if (action === 'import-new-curated') {
    await openNewSongsImport('CuratedLibrary')
    return
  }
  if (action === 'exit') {
    await requestMainWindowClose()
    return
  }
}
const handleOpenDialogFromChild = (e: Event) => {
  const detail = (e as CustomEvent<string>).detail
  if (typeof detail === 'string') {
    openDialog(detail)
  }
}
const {
  handleCloudSyncState,
  handleCloudSyncProgress,
  handleCloudSyncSummary,
  handleCloudSyncNotice,
  handleCloudSyncError
} = useCloudSyncEvents({ runtime, activeDialog })
const {
  handleCuratedLibrarySyncNotice,
  handleCuratedLibrarySyncNeedsJoin,
  handleCuratedLibraryPlaylistsChanged,
  consumePendingCuratedLibraryJoin
} = useCuratedLibrarySyncEvents()

useSetLibrarySyncEvents(activeDialog)

const handleMainWindowBlur = async () => {
  runtime.activeMenuUUID = ''
  closeMainWindowBrowseModeMenu()
}
const handleAnalysisRuntimeDownloadStateWrapper = (_e: unknown, payload: unknown) => {
  void handleAnalysisRuntimeDownloadState(payload)
}

onMounted(() => {
  // 只读取主进程内存中的可选组件状态；启动阶段绝不自动下载。
  void ensureOptionalComponentStatesLoaded()
  currentTimeTimer = setInterval(() => {
    currentTime.value = formatCurrentTime()
  }, 1000)
  songSearchWarmupTimer = setTimeout(() => {
    songSearchWarmupTimer = null
    if (runtime.librarySetupActive) return
    void window.electron.ipcRenderer.invoke('song-search:warmup').catch(() => {})
  }, 5000)
  emitter.on(MAIN_WINDOW_VOLUME_CHANGED_EVENT, handleMainWindowVolumeSync)
  emitter.on('settings/open', handleOpenSettingsRequest)
  hotkeys('F1', 'windowGlobal', () => {
    openDialog('menu.visitGithub')
  })

  const handleAltF4 = async () => {
    await requestMainWindowClose()
  }
  hotkeys('command+q', () => {
    handleAltF4()
    return false
  })
  hotkeys('alt+F4', () => {
    handleAltF4()
    return false
  })
  hotkeys('esc', () => {
    runtime.activeMenuUUID = ''
    closeMainWindowBrowseModeMenu()
  })
  const triggerRename = () => {
    try {
      if (runtime.selectSongListDialogShow) {
        const uuid = runtime.dialogSelectedSongListUUID
        if (uuid) emitter.emit('dialog/trigger-rename', uuid)
        return
      }
      const uuid = runtime.selectedPlaylistIds[0]
      if (uuid) emitter.emit('libraryArea/trigger-rename', uuid)
    } catch {}
  }
  if (runtime.platform === 'Mac') {
    hotkeys('enter', 'windowGlobal', (e) => {
      if (
        e.defaultPrevented ||
        (e.target instanceof Element && e.target.closest('button, a[href]'))
      )
        return
      e.preventDefault()
      triggerRename()
      return false
    })
  } else {
    hotkeys('f2', 'windowGlobal', (e) => {
      e.preventDefault()
      triggerRename()
      return false
    })
  }
  utils.setHotkeysScpoe('windowGlobal')
  installSearchFocusShortcut()
  window.electron.ipcRenderer.on('openDialogFromTray', handleOpenDialogFromTray)
  window.electron.ipcRenderer.on(
    'analysis-runtime-download-state',
    handleAnalysisRuntimeDownloadStateWrapper
  )
  window.electron.ipcRenderer.on('open-global-song-search', handleOpenGlobalSongSearch)
  window.electron.ipcRenderer.on('tray-action', handleTrayAction)
  window.electron.ipcRenderer.on('external-open/imported', handleExternalOpenImported)
  if (!runtime.librarySetupActive) {
    window.electron.ipcRenderer.send('external-open:renderer-ready')
  }
  window.electron.ipcRenderer.on('file-op-interrupted', handleFileOpInterrupted)
  window.electron.ipcRenderer.on('library-tree-updated', handleLibraryTreeUpdated)
  window.electron.ipcRenderer.on('library-merge:open-dialog', openLibraryMergeDialog)
  window.electron.ipcRenderer.on('curated-library-merge:open-dialog', openCuratedLibraryMergeDialog)
  window.electron.ipcRenderer.on('library-relocate:open-dialog', openLibraryRelocateDialog)

  window.addEventListener('pointerdown', handleContextMenuPointerDownCapture, true)
  window.addEventListener('pointerdown', handleMainWindowBrowseModeMenuPointerDown, true)
  window.addEventListener('click', handleContextMenuClickCapture, true)
  window.addEventListener('keydown', handleCtrlDoubleTapKeyDown, true)
  window.addEventListener('keyup', handleCtrlDoubleTapKeyUp, true)
  window.addEventListener('beforeunload', handleBeforeUnload)

  window.electron.ipcRenderer.on('mixtape:roster-changed', handleMixtapeRosterChanged)
  window.electron.ipcRenderer.on('mixtape-items-removed', handleMixtapeItemsRemoved)
  window.electron.ipcRenderer.on('dev-songlist-trace:state', handleDevSongListTraceState)
  window.electron.ipcRenderer.on('dev-songlist-trace:exported', handleDevSongListTraceExported)
  window.electron.ipcRenderer.on('dev-songlist-trace:error', handleDevSongListTraceError)
  emitter.on('songsRemoved', handleSongsRemovedForGlobalSearch)
  emitter.on('metadataBatchUpdated', handleMetadataBatchUpdatedForGlobalSearch)
  emitter.on('songMetadataUpdated', handleSongMetadataUpdatedForGlobalSearch)
  window.addEventListener('openDialogFromChild', handleOpenDialogFromChild)
  window.electron.ipcRenderer.on('cloudSync/state', handleCloudSyncState)
  window.electron.ipcRenderer.on('cloudSync/progress', handleCloudSyncProgress)
  window.electron.ipcRenderer.on('cloudSync/summary', handleCloudSyncSummary)
  window.electron.ipcRenderer.on('cloudSync/notice', handleCloudSyncNotice)
  window.electron.ipcRenderer.on('cloudSync/error', handleCloudSyncError)
  window.electron.ipcRenderer.on('curatedLibrarySync/notice', handleCuratedLibrarySyncNotice)
  window.electron.ipcRenderer.on('curatedLibrarySync/needsJoin', handleCuratedLibrarySyncNeedsJoin)
  window.electron.ipcRenderer.on(
    'curatedLibrarySync/playlistsChanged',
    handleCuratedLibraryPlaylistsChanged
  )
  void consumePendingCuratedLibraryJoin()
  window.electron.ipcRenderer.on('mainWindowBlur', handleMainWindowBlur)
  if (!runtime.librarySetupActive) {
    void refreshAnalysisRuntimeStatus().catch((error) => {
      console.error('[analysis-runtime] 启动时检查组件状态失败', error)
    })
    void waitForUserGuideIdentity().then(beginUserGuide)
  }
})

onBeforeUnmount(() => {
  uninstallSearchFocusShortcut()
  if (currentTimeTimer) {
    clearInterval(currentTimeTimer)
    currentTimeTimer = null
  }
  if (songSearchWarmupTimer) {
    clearTimeout(songSearchWarmupTimer)
    songSearchWarmupTimer = null
  }
  emitter.off(MAIN_WINDOW_VOLUME_CHANGED_EVENT, handleMainWindowVolumeSync)
  emitter.off('settings/open', handleOpenSettingsRequest)
  window.removeEventListener('pointerdown', handleContextMenuPointerDownCapture, true)
  window.removeEventListener('pointerdown', handleMainWindowBrowseModeMenuPointerDown, true)
  window.removeEventListener('click', handleContextMenuClickCapture, true)
  window.removeEventListener('keydown', handleCtrlDoubleTapKeyDown, true)
  window.removeEventListener('keyup', handleCtrlDoubleTapKeyUp, true)
  window.removeEventListener('beforeunload', handleBeforeUnload)
  window.electron.ipcRenderer.removeListener('openDialogFromTray', handleOpenDialogFromTray)
  window.electron.ipcRenderer.removeListener('open-global-song-search', handleOpenGlobalSongSearch)
  window.electron.ipcRenderer.removeListener('tray-action', handleTrayAction)
  window.electron.ipcRenderer.removeListener('external-open/imported', handleExternalOpenImported)
  window.electron.ipcRenderer.removeListener('file-op-interrupted', handleFileOpInterrupted)
  window.electron.ipcRenderer.removeListener('library-tree-updated', handleLibraryTreeUpdated)
  window.electron.ipcRenderer.removeListener('library-merge:open-dialog', openLibraryMergeDialog)
  window.electron.ipcRenderer.removeListener(
    'curated-library-merge:open-dialog',
    openCuratedLibraryMergeDialog
  )
  window.electron.ipcRenderer.removeListener(
    'library-relocate:open-dialog',
    openLibraryRelocateDialog
  )
  window.removeEventListener('openDialogFromChild', handleOpenDialogFromChild)
  window.electron.ipcRenderer.removeListener('cloudSync/state', handleCloudSyncState)
  window.electron.ipcRenderer.removeListener('cloudSync/progress', handleCloudSyncProgress)
  window.electron.ipcRenderer.removeListener('cloudSync/summary', handleCloudSyncSummary)
  window.electron.ipcRenderer.removeListener('cloudSync/notice', handleCloudSyncNotice)
  window.electron.ipcRenderer.removeListener('cloudSync/error', handleCloudSyncError)
  window.electron.ipcRenderer.removeListener(
    'curatedLibrarySync/notice',
    handleCuratedLibrarySyncNotice
  )
  window.electron.ipcRenderer.removeListener(
    'curatedLibrarySync/needsJoin',
    handleCuratedLibrarySyncNeedsJoin
  )
  window.electron.ipcRenderer.removeListener(
    'curatedLibrarySync/playlistsChanged',
    handleCuratedLibraryPlaylistsChanged
  )
  window.electron.ipcRenderer.removeListener('mainWindowBlur', handleMainWindowBlur)
  window.electron.ipcRenderer.removeListener('layoutConfigReaded', handleLayoutConfigReaded)
  window.electron.ipcRenderer.removeListener('mixtape:roster-changed', handleMixtapeRosterChanged)
  window.electron.ipcRenderer.removeListener('mixtape-items-removed', handleMixtapeItemsRemoved)
  window.electron.ipcRenderer.removeListener(
    'dev-songlist-trace:state',
    handleDevSongListTraceState
  )
  window.electron.ipcRenderer.removeListener(
    'dev-songlist-trace:exported',
    handleDevSongListTraceExported
  )
  window.electron.ipcRenderer.removeListener(
    'dev-songlist-trace:error',
    handleDevSongListTraceError
  )
  window.electron.ipcRenderer.removeListener(
    'analysis-runtime-download-state',
    handleAnalysisRuntimeDownloadStateWrapper
  )
  emitter.off('songsRemoved', handleSongsRemovedForGlobalSearch)
  emitter.off('metadataBatchUpdated', handleMetadataBatchUpdatedForGlobalSearch)
  emitter.off('songMetadataUpdated', handleSongMetadataUpdatedForGlobalSearch)
  contextMenuClickThroughGuard.clear()
}) // 清理全局事件监听与跨组件订阅
</script>
<template>
  <div style="height: 100%; max-height: 100%; width: 100%; display: flex; flex-direction: column">
    <div style="height: 35px; position: relative; z-index: var(--z-title-bar); overflow: visible">
      <titleComponent :title-text="mainWindowTitleText" @open-dialog="openDialog">
        <template #rightExtra>
          <TitleBarAudioVisualizer target="mainWindow" />
        </template>
      </titleComponent>
    </div>
    <div :style="mainWindowTopGapStyle" class="mainWindowTopGap">
      <div class="topToolbarLeftActions">
        <div
          ref="mainWindowBrowseModeMenuRef"
          class="topToolbarModeDropdown"
          data-user-guide-target="browse-mode"
        >
          <bubbleBoxTrigger
            tag="button"
            class="topToolbarModeButton"
            :class="{ 'is-open': mainWindowBrowseModeMenuOpen }"
            :title="mainWindowBrowseModeButtonLabel"
            :aria-expanded="mainWindowBrowseModeMenuOpen ? 'true' : 'false'"
            aria-haspopup="menu"
            type="button"
            @keydown.down.stop.prevent="openMainWindowBrowseModeMenu"
            @keydown.up.stop.prevent="openMainWindowBrowseModeMenu"
            @click.stop="toggleMainWindowBrowseModeMenu"
          >
            <span class="topToolbarModeButtonLabel" aria-live="polite" aria-atomic="true">
              <span v-if="isCheckingBrowseMode" class="topToolbarModeSpinner" aria-hidden="true" />
              {{ mainWindowBrowseModeButtonLabel }}
            </span>
            <svg
              class="topToolbarModeButtonCaret"
              viewBox="0 0 10 10"
              aria-hidden="true"
              focusable="false"
            >
              <path
                d="M2 3.25 5 6.25 8 3.25"
                fill="none"
                stroke="currentColor"
                stroke-width="1.4"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </bubbleBoxTrigger>
          <div
            v-if="mainWindowBrowseModeMenuOpen"
            class="topToolbarModeMenu"
            role="menu"
            :aria-label="mainWindowBrowseModeButtonLabel"
            @keydown.down.stop.prevent="moveBrowseModeFocus(1)"
            @keydown.up.stop.prevent="moveBrowseModeFocus(-1)"
            @keydown.esc.stop.prevent="closeMainWindowBrowseModeMenu(true)"
            @keydown.tab="closeMainWindowBrowseModeMenu(true)"
            @click.stop="() => {}"
          >
            <button
              v-for="item in mainWindowBrowseModeOptions"
              :key="item.value"
              class="topToolbarModeOption"
              :class="{ 'is-active': runtime.mainWindowBrowseMode === item.value }"
              type="button"
              role="menuitemradio"
              tabindex="-1"
              :aria-checked="runtime.mainWindowBrowseMode === item.value ? 'true' : 'false'"
              @click="void selectMainWindowBrowseMode(item.value)"
            >
              <span class="topToolbarModeOptionCheck">{{
                runtime.mainWindowBrowseMode === item.value ? '✓' : ''
              }}</span>
              <span class="topToolbarModeOptionLabel">{{ t(item.labelKey) }}</span>
            </button>
          </div>
        </div>
        <TopToolbarDeckToggle
          v-if="runtime.mainWindowBrowseMode === 'horizontal'"
          v-model="decksCollapsed"
        />
        <TopToolbarRecordingButton />
      </div>
      <div class="topToolbarActions">
        <HorizontalBrowseMasterMeter
          v-if="showHorizontalModeShell && horizontalBrowseMasterMeter.active"
          :pre-limiter-peak-left-db="horizontalBrowseMasterMeter.preLimiterPeakLeftDb"
          :pre-limiter-peak-right-db="horizontalBrowseMasterMeter.preLimiterPeakRightDb"
          :limiter-gain-reduction-db="horizontalBrowseMasterMeter.limiterGainReductionDb"
          :limiter-overload="horizontalBrowseMasterMeter.limiterOverload"
        />
        <WindowVolumeDial
          :shortcut="runtime.mainWindowBrowseMode === 'browser' ? '+ / −' : ''"
          :model-value="mainWindowVolume"
          :label="t('player.volumeControl')"
          :size="28"
          @update:model-value="handleMainWindowVolumeChange"
        />
        <bubbleBoxTrigger
          tag="button"
          class="topToolbarSettingButton"
          :style="topToolbarSettingIconStyle"
          :title="t('common.setting')"
          :aria-label="t('common.setting')"
          type="button"
          @click="openSettingsDialog()"
        >
          <span class="topToolbarSettingIcon"></span>
        </bubbleBoxTrigger>
        <span class="topToolbarTime">{{ currentTime }}</span>
      </div>
    </div>
    <HorizontalBrowseDeckArea
      v-if="showHorizontalModeShell"
      :view-mode="horizontalModeShellViewMode"
      :collapsed="decksCollapsed"
    />
    <MixtapeStudioPickerBar />
    <div style="flex: 1 1 auto; min-height: 0">
      <homePage />
    </div>
    <div
      style="
        width: 100%;
        background-color: var(--bg);
        border-top: 1px solid var(--border);
        box-sizing: border-box;
      "
    >
      <bottomInfoArea />
    </div>
  </div>
  <manualAddSongFingerprintDialog
    v-if="activeDialog == 'fingerprints.manualAdd'"
    @cancel="activeDialog = ''"
  />
  <exportSongFingerprintDialog
    v-if="activeDialog == 'fingerprints.exportDatabase'"
    @cancel="activeDialog = ''"
  />
  <importSongFingerprintDialog
    v-if="activeDialog == 'fingerprints.importDatabase'"
    @cancel="activeDialog = ''"
  />
  <CloudSyncDialogs v-model="activeDialog" />
  <settingDialog
    v-if="activeDialog == 'settings'"
    :initial-page="settingsInitialPage"
    :initial-setting-id="settingsInitialSettingId"
    @cancel="closeSettingsDialog"
  />
  <globalSongSearchDialog
    v-if="activeDialog == 'search.globalSong'"
    @cancel="activeDialog = ''"
    @locate="handleGlobalSongSearchLocate"
    @play="handleGlobalSongSearchPlay"
  />
  <FileOpInterruptedDialog
    v-if="interruptedFileOp"
    :key="interruptedFileOp.batchId"
    :batch-id="interruptedFileOp.batchId"
    :context="interruptedFileOp.context"
    :done="interruptedFileOp.done"
    :running="interruptedFileOp.running"
    :pending="interruptedFileOp.pending"
    @decide="sendFileOpControl"
  />
  <UserGuideIdentityOverlay v-if="userGuideIdentityVisible" @select="chooseUserGuideIdentity" />
  <UserGuideCard
    v-if="userGuideActiveStep && !runtime.confirmShow"
    :key="userGuideActiveStep"
    :step="userGuideActiveStep"
    :beat="userGuideActiveBeat"
    :rekordbox-user="userGuideIsRekordboxUser"
    :beat-number="userGuideBeatNumber"
    :beat-count="userGuideBeatCount"
    :has-next="userGuideHasNextBeat"
    @next="goNextUserGuideBeat"
    @skip="dismissUserGuideStep"
  />
  <DownloadTasksOverlay />
  <SongCartOverlay v-if="!runtime.librarySetupActive && runtime.setting.hideSongCart !== true" />
  <LibraryMergeDialog v-if="libraryMergeDialogVisible" @close="libraryMergeDialogVisible = false" />
  <LibraryMergeDialog
    v-if="curatedLibraryMergeDialogVisible"
    scope="curated"
    @close="curatedLibraryMergeDialogVisible = false"
  />
  <LibrarySetupOverlay v-if="runtime.librarySetupActive" />
  <cloudSyncSummaryDialog
    v-if="runtime.cloudSync.summaryVisible"
    :summary="runtime.cloudSync.summary"
    @close="runtime.closeCloudSyncSummary()"
  />
</template>
<style lang="scss" src="./App.scss"></style>
