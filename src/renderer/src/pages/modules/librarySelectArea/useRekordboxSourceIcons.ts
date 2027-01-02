import { notifyInterruptedDrives, openUsbSync, unifiedReplacement } from './openUsbSync'
import type { UsbBrowseLibraryType } from '@shared/rekordboxSources'
import type { ExternalDjSourceIcon } from './useExternalDjSourceIcons'
import { rendererFilePathKey, sameRendererFilePath } from '@renderer/utils/filePathComparison'
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import confirm from '@renderer/components/confirmDialog'
import {
  buildRekordboxSourceCacheKey,
  clearRekordboxSourceCache,
  clearRekordboxSourceCachesByKind,
  getCachedRekordboxSourceTree,
  getRememberedRekordboxSourceSelectedPlaylist,
  setCachedRekordboxSourceTree,
  shouldRefreshRekordboxSourceTree
} from '@renderer/utils/rekordboxLibraryCache'
import { t } from '@renderer/utils/translate'
import { showLegacyEngineLibrary } from '@renderer/utils/legacyEngineLibrary'
import emitter from '@renderer/utils/mitt'
import { openUsbImport } from '@renderer/utils/openUsbImport'
import { isUsbImportDrag, usbImportDropFiles } from '@renderer/utils/usbImportDrop'
import { buildRekordboxSourceChannel } from '@shared/rekordboxSources'
import { importCuratedArtistsFromPioneerSource } from '@renderer/composables/rekordboxDesktop/useImportCuratedArtists'
import {
  isRepairableRekordboxRuntimeError,
  useRekordboxRuntimeDownload
} from './rekordboxRuntimeDownload'
import { buildPioneerDriveEjectErrorContent } from './pioneerDriveEjectError'
import {
  buildPioneerDriveIcons,
  driveImportTarget,
  groupPioneerDriveIcons
} from './groupPioneerDriveIcons'
import { useRekordboxSourceMenuActions } from './useRekordboxSourceMenuActions'
import {
  buildDesktopSourceIcon,
  loadDesktopLibraryTreeForMenu as loadCachedDesktopTreeForMenu,
  loadPioneerDriveTreeForMenu as loadCachedPioneerTreeForMenu,
  readDesktopSourceRevision,
  resolvePlaylistIdForTree
} from './loadRekordboxSourceTreeForMenu'
import type {
  IMenu,
  IPioneerPlaylistTreeNode,
  IRekordboxLibraryBrowserState,
  IRekordboxSourceKind,
  IRekordboxSourceLibraryType
} from '../../../../../types/globals'

type HoverableIcon = {
  name: string
  grey: string
  white: string
  src: string
  showAlt: boolean
  i18nKey?: string
}

type PioneerDriveEjectResult = {
  success: boolean
  path: string
  code?: 'INVALID_PATH' | 'EJECT_COMMAND_FAILED' | 'EJECT_TIMEOUT' | 'UNSUPPORTED_PLATFORM'
  detail?: string
}

type RekordboxSourceTreeLoadResult = {
  treeNodes?: IPioneerPlaylistTreeNode[]
  driveName?: string
  sourceRootPath?: string
}

export type PioneerDriveIcon = HoverableIcon & {
  legacyEngineVersion?: string
  badge?: 'DL' | 'One' | '↻' | '!'
  syncState?: import('@shared/pioneerUsbSync').UsbSyncState
  key: string
  usbUuid?: string
  tooltip: string
  path: string
  libraryType: UsbBrowseLibraryType
}

export type PioneerDriveItem =
  PioneerDriveIcon | (Omit<PioneerDriveIcon, 'libraryType'> & { libraryType: 'blank' })

export type PioneerDriveGroup = {
  key: string
  path: string
  icons: PioneerDriveItem[]
}

export type RekordboxDesktopIcon = HoverableIcon & {
  key: string
  tooltip: string
  rootPath: string
}

type WholeLibraryArtistImportBusySource = {
  sourceKind: 'desktop' | 'usb' | ExternalDjSourceIcon['kind']
  physicalSourceKey: string
  sourceName: string
}

type UseRekordboxSourceIconsOptions = {
  runtime: ReturnType<typeof useRuntimeStore>
  usbDriveIconAsset: string
  rekordboxDesktopIconAsset: string
  updateSelectedIcon: (item: HoverableIcon | undefined) => void
  waitForUiIdle: (ms: number) => Promise<unknown>
  emitLibrarySelectedChange: (payload: { name: string }) => void
  onLibraryActivated?: () => void
  isOverlayActive?: () => boolean
}

const SOURCE_ICON_AUTO_REFRESH_INTERVAL_MS = 60_000

export function useRekordboxSourceIcons(options: UseRekordboxSourceIconsOptions) {
  const {
    runtime,
    usbDriveIconAsset,
    rekordboxDesktopIconAsset,
    updateSelectedIcon,
    waitForUiIdle,
    emitLibrarySelectedChange
  } = options

  const driveItems = ref<PioneerDriveItem[]>([])
  const pioneerDriveIcons = computed(() =>
    driveItems.value.filter((item): item is PioneerDriveIcon => item.libraryType !== 'blank')
  )
  const desktopLibraryIcon = ref<RekordboxDesktopIcon | null>(null)
  // 仅当 probe 明确缺 Python runtime 时出现可发现入口；其它不可用原因保持原行为。
  const desktopRuntimeMissing = ref(false)
  const ejectingDriveKeys = ref<string[]>([])
  const wholeLibraryArtistImportBusy = ref<WholeLibraryArtistImportBusySource | null>(null)
  let refreshTimer: ReturnType<typeof setInterval> | null = null
  let sourceTreeRequestToken = 0
  let refreshInFlight: Promise<void> | null = null
  let selectedDesktopCheckInFlight: Promise<void> | null = null

  const pioneerDriveGroups = computed<PioneerDriveGroup[]>(() =>
    groupPioneerDriveIcons(driveItems.value)
  )

  const normalizePhysicalPathKey = (value: string) =>
    rendererFilePathKey(String(value || '').replace(/[\\/]+$/, ''))

  const resolvePhysicalSourceKey = (sourceKind: 'desktop' | 'usb', rootPath?: string) => {
    if (sourceKind === 'desktop') return 'desktop'
    return `usb:${normalizePhysicalPathKey(rootPath || '')}`
  }

  const isWholeLibraryArtistImporting = () => Boolean(wholeLibraryArtistImportBusy.value)

  const isSamePhysicalImportSource = (sourceKind: 'desktop' | 'usb', rootPath?: string) =>
    wholeLibraryArtistImportBusy.value?.physicalSourceKey ===
    resolvePhysicalSourceKey(sourceKind, rootPath)

  const isImportingPioneerDriveIcon = (item: PioneerDriveItem) =>
    isSamePhysicalImportSource('usb', item.path)

  const isImportingDesktopLibraryIcon = computed(() =>
    isSamePhysicalImportSource('desktop', desktopLibraryIcon.value?.rootPath)
  )

  const buildWholeLibraryImportMenuItem = (): IMenu => {
    if (!isWholeLibraryArtistImporting()) {
      return { menuName: 'pioneer.importWholeLibraryArtistsToCurated' }
    }
    return {
      menuName: 'pioneer.importWholeLibraryArtistsToCurated',
      disabled: true,
      disabledReasonKey: 'pioneer.importArtistsBusyReason',
      disabledStatusKey: 'pioneer.menuStatusInProgress'
    }
  }

  const snapshotSelection = (): IRekordboxLibraryBrowserState => ({
    selectedSourceKey: runtime.pioneerDeviceLibrary.selectedSourceKey,
    usbUuid: runtime.pioneerDeviceLibrary.usbUuid,
    selectedSourceName: runtime.pioneerDeviceLibrary.selectedSourceName,
    selectedSourceRootPath: runtime.pioneerDeviceLibrary.selectedSourceRootPath,
    selectedSourceKind: runtime.pioneerDeviceLibrary.selectedSourceKind,
    selectedLibraryType: runtime.pioneerDeviceLibrary.selectedLibraryType,
    selectedPlaylistId: runtime.pioneerDeviceLibrary.selectedPlaylistId,
    loading: runtime.pioneerDeviceLibrary.loading,
    visibleSongCount: runtime.pioneerDeviceLibrary.visibleSongCount,
    pendingAnalysisCount: runtime.pioneerDeviceLibrary.pendingAnalysisCount,
    firstPendingAnalysisFilePath: runtime.pioneerDeviceLibrary.firstPendingAnalysisFilePath,
    visibleAnalysisProgressCount: runtime.pioneerDeviceLibrary.visibleAnalysisProgressCount,
    treeNodes: Array.isArray(runtime.pioneerDeviceLibrary.treeNodes)
      ? [...runtime.pioneerDeviceLibrary.treeNodes]
      : []
  })

  const restoreSelection = (snapshot: IRekordboxLibraryBrowserState) => {
    runtime.pioneerDeviceLibrary.selectedSourceKey = snapshot.selectedSourceKey
    runtime.pioneerDeviceLibrary.usbUuid = snapshot.usbUuid
    runtime.pioneerDeviceLibrary.selectedSourceName = snapshot.selectedSourceName
    runtime.pioneerDeviceLibrary.selectedSourceRootPath = snapshot.selectedSourceRootPath
    runtime.pioneerDeviceLibrary.selectedSourceKind = snapshot.selectedSourceKind
    runtime.pioneerDeviceLibrary.selectedLibraryType = snapshot.selectedLibraryType
    runtime.pioneerDeviceLibrary.selectedPlaylistId = snapshot.selectedPlaylistId
    runtime.pioneerDeviceLibrary.loading = snapshot.loading
    runtime.pioneerDeviceLibrary.visibleSongCount = snapshot.visibleSongCount
    runtime.pioneerDeviceLibrary.pendingAnalysisCount = snapshot.pendingAnalysisCount
    runtime.pioneerDeviceLibrary.firstPendingAnalysisFilePath =
      snapshot.firstPendingAnalysisFilePath
    runtime.pioneerDeviceLibrary.visibleAnalysisProgressCount =
      snapshot.visibleAnalysisProgressCount
    runtime.pioneerDeviceLibrary.treeNodes = Array.isArray(snapshot.treeNodes)
      ? [...snapshot.treeNodes]
      : []
  }

  const clearSelection = () => {
    sourceTreeRequestToken += 1
    runtime.pioneerDeviceLibrary.selectedSourceKey = ''
    runtime.pioneerDeviceLibrary.usbUuid = undefined
    runtime.pioneerDeviceLibrary.selectedSourceName = ''
    runtime.pioneerDeviceLibrary.selectedSourceRootPath = ''
    runtime.pioneerDeviceLibrary.selectedSourceKind = ''
    runtime.pioneerDeviceLibrary.selectedLibraryType = ''
    runtime.pioneerDeviceLibrary.selectedPlaylistId = 0
    runtime.pioneerDeviceLibrary.loading = false
    runtime.pioneerDeviceLibrary.visibleSongCount = 0
    runtime.pioneerDeviceLibrary.pendingAnalysisCount = 0
    runtime.pioneerDeviceLibrary.firstPendingAnalysisFilePath = ''
    runtime.pioneerDeviceLibrary.visibleAnalysisProgressCount = 0
    runtime.pioneerDeviceLibrary.treeNodes = []
  }

  const switchBackToFilterLibraryAfterExit = () => {
    if (runtime.libraryAreaSelected !== 'PioneerDeviceLibrary') return
    runtime.libraryAreaSelected = 'FilterLibrary'
  }

  const resolvePioneerDriveSourceCacheKey = (item: {
    key: string
    path: string
    libraryType: UsbBrowseLibraryType
  }) =>
    buildRekordboxSourceCacheKey({
      sourceKind: 'usb',
      sourceKey: item.key,
      rootPath: item.path,
      libraryType: item.libraryType
    })

  const resolveDesktopLibrarySourceCacheKey = (
    icon: Pick<RekordboxDesktopIcon, 'key' | 'rootPath'> | null | undefined
  ) =>
    buildRekordboxSourceCacheKey({
      sourceKind: 'desktop',
      sourceKey: icon?.key,
      rootPath: icon?.rootPath,
      libraryType: 'masterDb'
    })

  const isCurrentSelectedSource = (
    sourceKind: IRekordboxSourceKind,
    sourceKey: string,
    libraryType: IRekordboxSourceLibraryType
  ) =>
    runtime.pioneerDeviceLibrary.selectedSourceKind === sourceKind &&
    runtime.pioneerDeviceLibrary.selectedSourceKey === sourceKey &&
    runtime.pioneerDeviceLibrary.selectedLibraryType === libraryType

  const getErrorMessage = (error: unknown, fallbackMessage: string) => {
    if (error instanceof Error) {
      const message = String(error.message || '').trim()
      return message || fallbackMessage
    }
    return String(error || fallbackMessage)
  }

  const loadSourceTree = async (params: {
    sourceKind: IRekordboxSourceKind
    sourceKey: string
    sourceCacheKey: string
    rootPath: string
    libraryType: IRekordboxSourceLibraryType
    usbUuid?: string
    preferredPlaylistId: number
    hasCachedTree: boolean
    revision?: string
    fallbackSourceName: string
    loadTree: () => Promise<RekordboxSourceTreeLoadResult>
    loadTreeFailedMessage: string
    resolveSourceName?: (result: RekordboxSourceTreeLoadResult) => string
    resolveRootPath?: (result: RekordboxSourceTreeLoadResult) => string
    reservedRequestToken?: number
  }) => {
    const requestToken = params.reservedRequestToken ?? ++sourceTreeRequestToken
    const {
      sourceKind,
      sourceKey,
      sourceCacheKey,
      rootPath,
      libraryType,
      preferredPlaylistId,
      hasCachedTree,
      revision,
      fallbackSourceName,
      loadTree,
      loadTreeFailedMessage,
      resolveSourceName,
      resolveRootPath
    } = params

    try {
      const result = await loadTree()
      const treeNodes = Array.isArray(result?.treeNodes) ? result.treeNodes : []
      const currentSelectedPlaylistId = isCurrentSelectedSource(sourceKind, sourceKey, libraryType)
        ? Number(runtime.pioneerDeviceLibrary.selectedPlaylistId) || 0
        : 0
      const resolvedPlaylistId = resolvePlaylistIdForTree(
        treeNodes,
        currentSelectedPlaylistId > 0
          ? currentSelectedPlaylistId
          : hasCachedTree
            ? 0
            : preferredPlaylistId
      )

      setCachedRekordboxSourceTree(sourceCacheKey, treeNodes, {
        selectedPlaylistId: resolvedPlaylistId,
        revision
      })

      if (!isCurrentSelectedSource(sourceKind, sourceKey, libraryType)) return
      if (requestToken !== sourceTreeRequestToken) return
      runtime.pioneerDeviceLibrary.usbUuid = params.usbUuid

      if (JSON.stringify(runtime.pioneerDeviceLibrary.treeNodes) !== JSON.stringify(treeNodes)) {
        runtime.pioneerDeviceLibrary.treeNodes = treeNodes
      }
      if (runtime.pioneerDeviceLibrary.selectedPlaylistId !== resolvedPlaylistId) {
        runtime.pioneerDeviceLibrary.selectedPlaylistId = resolvedPlaylistId
      }
      const sourceName = resolveSourceName?.(result) || fallbackSourceName
      if (runtime.pioneerDeviceLibrary.selectedSourceName !== sourceName) {
        runtime.pioneerDeviceLibrary.selectedSourceName = sourceName
      }
      const nextRootPath = resolveRootPath?.(result) || rootPath
      if (
        !sameRendererFilePath(runtime.pioneerDeviceLibrary.selectedSourceRootPath, nextRootPath)
      ) {
        runtime.pioneerDeviceLibrary.selectedSourceRootPath = nextRootPath
      }
    } catch (error) {
      if (!isCurrentSelectedSource(sourceKind, sourceKey, libraryType)) return
      if (requestToken !== sourceTreeRequestToken) return

      if (!hasCachedTree) {
        runtime.pioneerDeviceLibrary.treeNodes = []
        runtime.pioneerDeviceLibrary.selectedPlaylistId = 0
        await confirm({
          title: t('common.error'),
          content: [getErrorMessage(error, loadTreeFailedMessage)],
          confirmShow: false
        })
        return
      }
    } finally {
      if (
        isCurrentSelectedSource(sourceKind, sourceKey, libraryType) &&
        requestToken === sourceTreeRequestToken
      ) {
        runtime.pioneerDeviceLibrary.loading = false
      }
    }
  }

  const refreshPioneerDriveIcons = async (options: { force?: boolean } = {}): Promise<void> => {
    try {
      const previousIcons = [...pioneerDriveIcons.value]
      const result = await window.electron.ipcRenderer.invoke(
        buildRekordboxSourceChannel('usb', 'list-removable-drives'),
        { forceRefresh: options.force === true }
      )
      const items = buildPioneerDriveIcons(result, usbDriveIconAsset)
      if (JSON.stringify(driveItems.value) !== JSON.stringify(items)) {
        driveItems.value = items
        notifyInterruptedDrives(pioneerDriveIcons.value, previousIcons, refreshPioneerDriveIcons)
      }

      const nextIcons = pioneerDriveIcons.value
      // The sidebar and each open pane own separate browser state. Refresh
      // only their labels, without reopening the playlist or changing selection.
      const { single, left, right } = runtime.songsAreaPanels.panes
      for (const browser of [
        runtime.pioneerDeviceLibrary,
        single.djPlaylist?.browser,
        left.djPlaylist?.browser,
        right.djPlaylist?.browser
      ]) {
        if (browser?.selectedSourceKind !== 'usb') continue
        const current = nextIcons.find((icon) => icon.key === browser.selectedSourceKey)
        if (
          current &&
          current.libraryType === browser.selectedLibraryType &&
          sameRendererFilePath(current.path, browser.selectedSourceRootPath) &&
          current.tooltip !== browser.selectedSourceName
        )
          browser.selectedSourceName = current.tooltip
      }
      const nextCacheKeys = new Set(
        nextIcons.map((icon) => resolvePioneerDriveSourceCacheKey(icon)).filter(Boolean)
      )
      for (const icon of previousIcons) {
        const cacheKey = resolvePioneerDriveSourceCacheKey(icon)
        if (!cacheKey || nextCacheKeys.has(cacheKey)) continue
        clearRekordboxSourceCache(cacheKey)
      }

      if (runtime.pioneerDeviceLibrary.selectedSourceKind !== 'usb') return
      if (!runtime.pioneerDeviceLibrary.selectedSourceKey) return
      const target = pioneerDriveIcons.value.find(
        (icon) => icon.key === runtime.pioneerDeviceLibrary.selectedSourceKey
      )
      if (!target) {
        const { selectedSourceRootPath, usbUuid } = runtime.pioneerDeviceLibrary
        const replacement = unifiedReplacement(nextIcons, selectedSourceRootPath, usbUuid)
        if (replacement && runtime.libraryAreaSelected === 'PioneerDeviceLibrary')
          return clickPioneerDriveIcon(replacement)
        clearSelection()
        switchBackToFilterLibraryAfterExit()
        return
      }
      if (runtime.libraryAreaSelected === 'PioneerDeviceLibrary') {
        updateSelectedIcon(target)
      }
    } catch (error) {
      console.error('[librarySelectArea] refresh pioneer drives failed', error)
      driveItems.value = []
    }
  }

  const refreshDesktopLibraryIcon = async (options: { force?: boolean } = {}) => {
    try {
      const previousIcon = desktopLibraryIcon.value
      const probe = (await window.electron.ipcRenderer.invoke(
        buildRekordboxSourceChannel('desktop', 'probe'),
        { forceRefresh: options.force === true }
      )) as {
        available?: boolean
        sourceRootPath?: string
        errorCode?: string
      } | null
      if (!probe?.available || !probe?.sourceRootPath) {
        desktopRuntimeMissing.value = isRepairableRekordboxRuntimeError(probe?.errorCode)
        clearRekordboxSourceCachesByKind('desktop')
        desktopLibraryIcon.value = null
        if (runtime.pioneerDeviceLibrary.selectedSourceKind === 'desktop') {
          clearSelection()
          switchBackToFilterLibraryAfterExit()
        }
        return
      }
      desktopRuntimeMissing.value = false

      const desktopLabel = t('library.rekordboxDesktopLibrary')
      const nextIcon = buildDesktopSourceIcon(probe, desktopLabel, rekordboxDesktopIconAsset)
      const iconChanged = JSON.stringify(previousIcon) !== JSON.stringify(nextIcon)
      if (iconChanged) desktopLibraryIcon.value = nextIcon

      const previousCacheKey = resolveDesktopLibrarySourceCacheKey(previousIcon)
      const nextCacheKey = resolveDesktopLibrarySourceCacheKey(nextIcon)
      if (previousCacheKey && nextCacheKey && previousCacheKey !== nextCacheKey) {
        clearRekordboxSourceCache(previousCacheKey)
      }

      if (
        runtime.libraryAreaSelected === 'PioneerDeviceLibrary' &&
        runtime.pioneerDeviceLibrary.selectedSourceKind === 'desktop' &&
        runtime.pioneerDeviceLibrary.selectedSourceKey === nextIcon.key
      ) {
        if (iconChanged) updateSelectedIcon(nextIcon)
      }
    } catch (error) {
      console.error('[librarySelectArea] refresh desktop rekordbox failed', error)
      desktopRuntimeMissing.value = false
      desktopLibraryIcon.value = null
    }
  }

  const shouldAutoRefreshSources = () => {
    if (runtime.isProgressing) return false
    if (typeof document === 'undefined') return true
    if (document.visibilityState !== 'visible') return false
    try {
      if (typeof document.hasFocus === 'function' && !document.hasFocus()) {
        return false
      }
    } catch {}
    return true
  }

  const refreshRekordboxSourceIcons = async (options: { force?: boolean } = {}) => {
    if (runtime.isProgressing) return
    if (!options.force && !shouldAutoRefreshSources()) return
    if (refreshInFlight) {
      await refreshInFlight
      return
    }

    const task = (async () => {
      await Promise.all([refreshPioneerDriveIcons(options), refreshDesktopLibraryIcon(options)])
    })()
    refreshInFlight = task
    try {
      await task
    } finally {
      if (refreshInFlight === task) {
        refreshInFlight = null
      }
    }
  }

  const { downloading: desktopRuntimeDownloading, download: downloadDesktopRuntime } =
    useRekordboxRuntimeDownload(() => refreshRekordboxSourceIcons({ force: true }))

  const clearExternalDjSelection = () => {
    runtime.externalDjLibrary.selectedKind = null
    runtime.externalDjLibrary.selectedSourceKey = ''
    runtime.externalDjLibrary.selectedSourcePath = ''
  }

  const loadUsbTree = (
    item: PioneerDriveIcon,
    preferredPlaylistId: number,
    hasCachedTree: boolean
  ) =>
    loadSourceTree({
      sourceKind: 'usb',
      sourceKey: item.key,
      sourceCacheKey: resolvePioneerDriveSourceCacheKey(item),
      rootPath: item.path,
      libraryType: item.libraryType,
      usbUuid: item.usbUuid,
      preferredPlaylistId,
      hasCachedTree,
      fallbackSourceName: item.tooltip,
      loadTree: () =>
        window.electron.ipcRenderer.invoke(
          buildRekordboxSourceChannel('usb', 'load-tree'),
          item.path,
          item.libraryType,
          item.usbUuid
        ) as Promise<RekordboxSourceTreeLoadResult>,
      loadTreeFailedMessage: t('pioneer.loadTreeFailed'),
      resolveSourceName: (result) => String(result?.driveName || '').trim() || item.tooltip,
      resolveRootPath: () => item.path
    })

  const clickPioneerDriveIcon = async (item: PioneerDriveItem) => {
    if (!item.path || isEjectingPioneerDriveIcon(item)) return
    if (item.libraryType === 'blank') return openUsbImport({ rootPath: item.path })
    if (item.legacyEngineVersion) return showLegacyEngineLibrary(item.legacyEngineVersion)
    if (item.syncState === 'interrupted') return openUsbSync(item, refreshPioneerDriveIcons)
    options.onLibraryActivated?.()
    clearExternalDjSelection()
    const sourceCacheKey = resolvePioneerDriveSourceCacheKey(item)
    const cachedTree = getCachedRekordboxSourceTree(sourceCacheKey)
    const preferredPlaylistId =
      runtime.pioneerDeviceLibrary.selectedSourceKind === 'usb' &&
      runtime.pioneerDeviceLibrary.selectedSourceKey === item.key &&
      runtime.pioneerDeviceLibrary.selectedLibraryType === item.libraryType
        ? Number(runtime.pioneerDeviceLibrary.selectedPlaylistId) || 0
        : getRememberedRekordboxSourceSelectedPlaylist(sourceCacheKey)
    const restoredPlaylistId = cachedTree
      ? resolvePlaylistIdForTree(cachedTree.treeNodes, preferredPlaylistId)
      : 0

    runtime.pioneerDeviceLibrary.selectedSourceKey = item.key
    runtime.pioneerDeviceLibrary.usbUuid = cachedTree ? item.usbUuid : undefined
    runtime.pioneerDeviceLibrary.selectedSourceName = item.tooltip
    runtime.pioneerDeviceLibrary.selectedSourceRootPath = item.path
    runtime.pioneerDeviceLibrary.selectedSourceKind = 'usb'
    runtime.pioneerDeviceLibrary.selectedLibraryType = item.libraryType
    runtime.pioneerDeviceLibrary.selectedPlaylistId = restoredPlaylistId
    runtime.pioneerDeviceLibrary.loading = !cachedTree
    runtime.pioneerDeviceLibrary.treeNodes = cachedTree ? cachedTree.treeNodes : []
    updateSelectedIcon(item)
    runtime.libraryAreaSelected = 'PioneerDeviceLibrary'
    emitLibrarySelectedChange({ name: 'PioneerDeviceLibrary' })

    if (cachedTree && !shouldRefreshRekordboxSourceTree(sourceCacheKey)) {
      sourceTreeRequestToken += 1
      return
    }

    const task = loadUsbTree(item, preferredPlaylistId, Boolean(cachedTree))
    if (!cachedTree) {
      await task
    } else {
      void task
    }
  }
  const clickDesktopLibraryIcon = async (clickOptions: { interactive?: boolean } = {}) => {
    const interactive = clickOptions.interactive !== false
    const icon = desktopLibraryIcon.value
    if (!icon?.rootPath) return
    if (!interactive && options.isOverlayActive?.()) return
    const alreadyCurrent =
      runtime.libraryAreaSelected === 'PioneerDeviceLibrary' &&
      runtime.pioneerDeviceLibrary.selectedSourceKind === 'desktop' &&
      runtime.pioneerDeviceLibrary.selectedSourceKey === icon.key
    if (!interactive && !alreadyCurrent) return
    if (interactive && alreadyCurrent) options.onLibraryActivated?.()
    const requestToken = ++sourceTreeRequestToken
    const sourceCacheKey = resolveDesktopLibrarySourceCacheKey(icon)
    const cachedTree = getCachedRekordboxSourceTree(sourceCacheKey)
    let revision: string
    try {
      revision = await readDesktopSourceRevision()
    } catch (error) {
      if (interactive && requestToken === sourceTreeRequestToken) {
        await confirm({
          title: t('common.error'),
          content: [getErrorMessage(error, t('rekordboxDesktop.loadTreeFailed'))],
          confirmShow: false
        })
      }
      return
    }
    if (requestToken !== sourceTreeRequestToken) return
    if (!interactive && options.isOverlayActive?.()) return
    if (alreadyCurrent && !isCurrentSelectedSource('desktop', icon.key, 'masterDb')) return
    if (interactive && !alreadyCurrent) options.onLibraryActivated?.()
    if (alreadyCurrent && cachedTree?.revision && cachedTree.revision === revision) return
    const preferredPlaylistId =
      runtime.pioneerDeviceLibrary.selectedSourceKind === 'desktop' &&
      runtime.pioneerDeviceLibrary.selectedSourceKey === icon.key
        ? Number(runtime.pioneerDeviceLibrary.selectedPlaylistId) || 0
        : getRememberedRekordboxSourceSelectedPlaylist(sourceCacheKey)
    const restoredPlaylistId = cachedTree
      ? resolvePlaylistIdForTree(cachedTree.treeNodes, preferredPlaylistId)
      : 0

    if (!alreadyCurrent) {
      clearExternalDjSelection()
      runtime.pioneerDeviceLibrary.selectedSourceKey = icon.key
      runtime.pioneerDeviceLibrary.usbUuid = undefined
      runtime.pioneerDeviceLibrary.selectedSourceName = t('library.rekordboxDesktopLibrary')
      runtime.pioneerDeviceLibrary.selectedSourceRootPath = icon.rootPath
      runtime.pioneerDeviceLibrary.selectedSourceKind = 'desktop'
      runtime.pioneerDeviceLibrary.selectedLibraryType = 'masterDb'
      runtime.pioneerDeviceLibrary.selectedPlaylistId = restoredPlaylistId
      runtime.pioneerDeviceLibrary.loading = !cachedTree
      runtime.pioneerDeviceLibrary.treeNodes = cachedTree ? cachedTree.treeNodes : []
      updateSelectedIcon(icon)
      runtime.libraryAreaSelected = 'PioneerDeviceLibrary'
      emitLibrarySelectedChange({ name: 'PioneerDeviceLibrary' })
    }

    if (cachedTree?.revision && cachedTree.revision === revision) return
    const selectedPlaylistIdBefore = runtime.pioneerDeviceLibrary.selectedPlaylistId

    const task = loadSourceTree({
      sourceKind: 'desktop',
      sourceKey: icon.key,
      sourceCacheKey,
      rootPath: icon.rootPath,
      libraryType: 'masterDb',
      preferredPlaylistId,
      hasCachedTree: Boolean(cachedTree),
      revision,
      fallbackSourceName: t('library.rekordboxDesktopLibrary'),
      loadTree: () =>
        window.electron.ipcRenderer.invoke(
          buildRekordboxSourceChannel('desktop', 'load-tree')
        ) as Promise<RekordboxSourceTreeLoadResult>,
      loadTreeFailedMessage: t('rekordboxDesktop.loadTreeFailed'),
      resolveSourceName: () => t('library.rekordboxDesktopLibrary'),
      resolveRootPath: (result) => String(result?.sourceRootPath || '').trim() || icon.rootPath,
      reservedRequestToken: requestToken
    })
    await task
    if (
      requestToken === sourceTreeRequestToken &&
      isCurrentSelectedSource('desktop', icon.key, 'masterDb') &&
      alreadyCurrent &&
      selectedPlaylistIdBefore > 0 &&
      runtime.pioneerDeviceLibrary.selectedPlaylistId === selectedPlaylistIdBefore
    ) {
      emitter.emit('dj-library:refresh-selected-playlist', {
        sourceKey: icon.key,
        playlistId: selectedPlaylistIdBefore
      })
    }
  }

  const runWithWholeLibraryArtistImporting = async <T>(
    source: WholeLibraryArtistImportBusySource,
    task: () => Promise<T>
  ): Promise<T> => {
    wholeLibraryArtistImportBusy.value = source
    try {
      return await task()
    } finally {
      if (wholeLibraryArtistImportBusy.value?.physicalSourceKey === source.physicalSourceKey) {
        wholeLibraryArtistImportBusy.value = null
      }
    }
  }

  const importDesktopWholeLibraryArtists = async () => {
    const icon = desktopLibraryIcon.value
    if (!icon?.rootPath || isWholeLibraryArtistImporting()) return
    const source = {
      sourceKind: 'desktop' as const,
      physicalSourceKey: resolvePhysicalSourceKey('desktop', icon.rootPath),
      sourceName: icon.tooltip || t('library.rekordboxDesktopLibrary')
    }
    await importCuratedArtistsFromPioneerSource({
      scope: 'wholeLibrary',
      sourceKind: 'desktop',
      sourceRootPath: icon.rootPath,
      sourceLibraryType: 'masterDb',
      sourceName: source.sourceName,
      runWithBusy: (task) => runWithWholeLibraryArtistImporting(source, task),
      isBusy: isWholeLibraryArtistImporting
    })
  }

  const importPioneerDriveWholeLibraryArtists = async (item: PioneerDriveIcon) => {
    if (!item.path || isWholeLibraryArtistImporting()) return
    const source = {
      sourceKind: 'usb' as const,
      physicalSourceKey: resolvePhysicalSourceKey('usb', item.path),
      sourceName: item.tooltip
    }
    await importCuratedArtistsFromPioneerSource({
      scope: 'wholeLibrary',
      sourceKind: 'usb',
      sourceRootPath: item.path,
      sourceLibraryType: item.libraryType,
      sourceName: source.sourceName,
      runWithBusy: (task) => runWithWholeLibraryArtistImporting(source, task),
      isBusy: isWholeLibraryArtistImporting
    })
  }

  const isEjectingPioneerDriveIcon = (item: PioneerDriveItem) =>
    ejectingDriveKeys.value.includes(normalizePhysicalPathKey(item.path))

  const usbDropKey = ref('')
  const clearUsbDrop = () => {
    usbDropKey.value = ''
  }
  const usbDragTarget = (item: PioneerDriveItem) =>
    !isEjectingPioneerDriveIcon(item) && !isImportingPioneerDriveIcon(item)
      ? driveImportTarget(item)
      : undefined
  const dragOverUsbDrive = (event: DragEvent, item: PioneerDriveItem) => {
    usbDropKey.value = usbDragTarget(item) && isUsbImportDrag(event, runtime) ? item.key : ''
    if (event.dataTransfer) event.dataTransfer.dropEffect = usbDropKey.value ? 'copy' : 'none'
  }
  const dropOnUsbDrive = async (event: DragEvent, item: PioneerDriveItem) => {
    clearUsbDrop()
    const target = usbDragTarget(item)
    if (!target) return
    const filePaths = usbImportDropFiles(event, runtime)
    if (filePaths.length) await openUsbImport({ ...target, filePaths })
  }

  const isSelectedPioneerDrive = (item: PioneerDriveItem) =>
    runtime.pioneerDeviceLibrary.selectedSourceKind === 'usb' &&
    normalizePhysicalPathKey(runtime.pioneerDeviceLibrary.selectedSourceRootPath) ===
      normalizePhysicalPathKey(item.path)

  const suspendSelectedPioneerDriveBeforeEject = async (item: PioneerDriveItem) => {
    if (!isSelectedPioneerDrive(item)) return null

    const snapshot = snapshotSelection()
    clearSelection()
    if (runtime.libraryAreaSelected === 'PioneerDeviceLibrary') {
      runtime.songsArea.songListUUID = ''
    }

    await nextTick()
    await waitForUiIdle(250)
    return snapshot
  }

  const buildEjectErrorContent = (result?: PioneerDriveEjectResult) =>
    buildPioneerDriveEjectErrorContent(result)

  const isSelectionStillSuspended = () =>
    !runtime.pioneerDeviceLibrary.selectedSourceKey && !runtime.externalDjLibrary.selectedSourceKey

  const ejectPioneerDriveIcon = async (item: PioneerDriveItem) => {
    if (isEjectingPioneerDriveIcon(item)) return
    const driveKey = normalizePhysicalPathKey(item.path)
    ejectingDriveKeys.value = [...ejectingDriveKeys.value, driveKey]
    const suspendedSelection = await suspendSelectedPioneerDriveBeforeEject(item)
    try {
      const result = (await window.electron.ipcRenderer.invoke(
        buildRekordboxSourceChannel('usb', 'eject-drive'),
        item.path
      )) as PioneerDriveEjectResult

      if (!result?.success) {
        await confirm({
          title: t('common.error'),
          content: buildEjectErrorContent(result),
          confirmShow: false,
          innerHeight: 0,
          canCopyText: true
        })
        if (
          suspendedSelection &&
          isSelectionStillSuspended() &&
          runtime.libraryAreaSelected === 'PioneerDeviceLibrary'
        ) {
          restoreSelection(suspendedSelection)
        }
        return
      }

      if ((suspendedSelection && isSelectionStillSuspended()) || isSelectedPioneerDrive(item)) {
        clearSelection()
        switchBackToFilterLibraryAfterExit()
      }
      driveItems.value = driveItems.value.filter((icon) => {
        if (normalizePhysicalPathKey(icon.path) !== driveKey) return true
        if (icon.libraryType !== 'blank')
          clearRekordboxSourceCache(resolvePioneerDriveSourceCacheKey(icon))
        return false
      })
      await refreshPioneerDriveIcons({ force: true })
    } catch (error) {
      if (
        suspendedSelection &&
        isSelectionStillSuspended() &&
        runtime.libraryAreaSelected === 'PioneerDeviceLibrary'
      ) {
        restoreSelection(suspendedSelection)
      }
      await confirm({
        title: t('common.error'),
        content: buildEjectErrorContent({
          success: false,
          path: item.path,
          code: 'EJECT_COMMAND_FAILED',
          detail: getErrorMessage(error, '')
        }),
        confirmShow: false,
        innerHeight: 0,
        canCopyText: true
      })
    } finally {
      ejectingDriveKeys.value = ejectingDriveKeys.value.filter((key) => key !== driveKey)
    }
  }

  const loadPioneerDriveTreeForMenu = (item: PioneerDriveIcon) =>
    loadCachedPioneerTreeForMenu(
      resolvePioneerDriveSourceCacheKey(item),
      item.path,
      item.libraryType
    )

  const loadDesktopLibraryTreeForMenu = (icon: RekordboxDesktopIcon) =>
    loadCachedDesktopTreeForMenu(resolveDesktopLibrarySourceCacheKey(icon), icon.rootPath)

  const {
    isImportingExternalLibraryIcon,
    handlePioneerDriveContextmenu,
    handleDesktopLibraryContextmenu
  } = useRekordboxSourceMenuActions({
    runtime,
    desktopLibraryIcon,
    wholeLibraryArtistImportBusy,
    isImportingDesktopLibraryIcon,
    isWholeLibraryArtistImporting,
    isImportingPioneerDriveIcon,
    isEjectingPioneerDriveIcon,
    buildWholeLibraryImportMenuItem,
    runWithWholeLibraryArtistImporting,
    getErrorMessage,
    loadPioneerDriveTreeForMenu,
    loadDesktopLibraryTreeForMenu,
    importPioneerDriveWholeLibraryArtists,
    importDesktopWholeLibraryArtists,
    ejectPioneerDriveIcon,
    refreshPioneerDriveIcons
  })

  const isSelectedPioneerDriveIcon = (item: PioneerDriveItem) =>
    runtime.libraryAreaSelected === 'PioneerDeviceLibrary' &&
    runtime.pioneerDeviceLibrary.selectedSourceKind === 'usb' &&
    runtime.pioneerDeviceLibrary.selectedSourceKey === item.key

  const isSelectedDesktopLibraryIcon = computed(
    () =>
      runtime.libraryAreaSelected === 'PioneerDeviceLibrary' &&
      runtime.pioneerDeviceLibrary.selectedSourceKind === 'desktop' &&
      runtime.pioneerDeviceLibrary.selectedSourceKey === desktopLibraryIcon.value?.key
  )

  const checkSelectedDesktopLibrary = () => {
    if (options.isOverlayActive?.()) return
    if (!isSelectedDesktopLibraryIcon.value || selectedDesktopCheckInFlight) return
    const task = clickDesktopLibraryIcon({ interactive: false })
    selectedDesktopCheckInFlight = task
    void task
      .finally(() => {
        if (selectedDesktopCheckInFlight === task) selectedDesktopCheckInFlight = null
      })
      .catch((error) => console.error('[rekordboxSourceIcons] refresh failed', error))
  }

  const handleWindowFocus = () => {
    void refreshRekordboxSourceIcons()
    checkSelectedDesktopLibrary()
  }

  const handleDocumentVisibilityChange = () => {
    if (typeof document === 'undefined') return
    if (document.visibilityState !== 'visible') return
    void refreshRekordboxSourceIcons()
    checkSelectedDesktopLibrary()
  }

  // Playlist edits can consume a pending sync. The import flow already
  // performs its own refresh, so only handle local playlist writes here.
  let statusRefresh: Promise<void> | undefined
  const handlePlaylistWrite = async (payload: unknown) => {
    if (
      !payload ||
      typeof payload !== 'object' ||
      !('originToken' in payload) ||
      !('rootPath' in payload)
    )
      return
    const { rootPath } = payload
    if (typeof rootPath !== 'string') return
    const pending = () =>
      pioneerDriveIcons.value.some(
        (icon) => icon.syncState === 'pending' && sameRendererFilePath(icon.path, rootPath)
      )
    if (!pending()) return
    await refreshInFlight
    if (!pending()) return
    statusRefresh ??= refreshPioneerDriveIcons({ force: true }).finally(() => {
      statusRefresh = undefined
    })
    await statusRefresh
  }

  const handleUsbImported = async (payload: unknown) => {
    const sourceKey = runtime.pioneerDeviceLibrary.selectedSourceKey
    const token = sourceTreeRequestToken
    await refreshInFlight
    await refreshPioneerDriveIcons({ force: true })
    const item = pioneerDriveIcons.value.find(isSelectedPioneerDriveIcon)
    const library = runtime.pioneerDeviceLibrary
    if (
      !item ||
      item.libraryType === 'engineLibrary' ||
      item.key !== sourceKey ||
      item.usbUuid !== library.usbUuid ||
      item.libraryType !== library.selectedLibraryType ||
      token !== sourceTreeRequestToken ||
      !payload ||
      typeof payload !== 'object' ||
      !('rootPath' in payload) ||
      !sameRendererFilePath(payload.rootPath, item.path)
    )
      return

    // 已打开的同库窗格会响应 pioneerUsb/changed。仅浏览侧栏时单独重读，不重新激活设备。
    const { panes, splitEnabled } = runtime.songsAreaPanels
    const visible = splitEnabled ? [panes.left, panes.right] : [panes.single]
    if (visible.some((pane) => pane.djPlaylist?.browser.selectedSourceKey === item.key)) return
    await loadUsbTree(item, library.selectedPlaylistId, library.treeNodes.length > 0)
  }

  onMounted(() => {
    emitter.on('pioneerUsb/changed', handlePlaylistWrite)
    emitter.on('pioneerUsb/imported', handleUsbImported)
    window.addEventListener('blur', clearUsbDrop)
    window.addEventListener('dragend', clearUsbDrop, true)
    void refreshRekordboxSourceIcons({ force: true })
    refreshTimer = setInterval(() => {
      void refreshRekordboxSourceIcons()
    }, SOURCE_ICON_AUTO_REFRESH_INTERVAL_MS)
    window.addEventListener('focus', handleWindowFocus)
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleDocumentVisibilityChange)
    }
  })

  onUnmounted(() => {
    emitter.off('pioneerUsb/changed', handlePlaylistWrite)
    emitter.off('pioneerUsb/imported', handleUsbImported)
    window.removeEventListener('blur', clearUsbDrop)
    window.removeEventListener('dragend', clearUsbDrop, true)
    if (refreshTimer) {
      clearInterval(refreshTimer)
      refreshTimer = null
    }
    window.removeEventListener('focus', handleWindowFocus)
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleDocumentVisibilityChange)
    }
  })

  watch(
    () => runtime.libraryAreaSelected,
    (next) => {
      if (next !== 'PioneerDeviceLibrary') return
      void refreshRekordboxSourceIcons({ force: true })
    }
  )

  return {
    pioneerDriveIcons,
    pioneerDriveGroups,
    usbDropKey,
    clearUsbDrop,
    dragOverUsbDrive,
    dropOnUsbDrive,
    desktopLibraryIcon,
    desktopRuntimeMissing,
    desktopRuntimeDownloading,
    downloadDesktopRuntime,
    refreshRekordboxSourceIcons,
    clickPioneerDriveIcon,
    clickDesktopLibraryIcon,
    handlePioneerDriveContextmenu,
    handleDesktopLibraryContextmenu,
    isImportingExternalLibraryIcon,
    isEjectingPioneerDriveIcon,
    isImportingPioneerDriveIcon,
    isImportingDesktopLibraryIcon,
    isSelectedPioneerDriveIcon,
    isSelectedDesktopLibraryIcon
  }
}
