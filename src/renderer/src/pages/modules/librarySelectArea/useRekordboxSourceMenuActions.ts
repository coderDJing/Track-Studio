import type { ComputedRef, Ref } from 'vue'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import confirm from '@renderer/components/confirmDialog'
import rightClickMenu from '@renderer/components/rightClickMenu'
import { t } from '@renderer/utils/translate'
import { showLegacyEngineLibrary } from '@renderer/utils/legacyEngineLibrary'
import emitter from '@renderer/utils/mitt'
import {
  collectRekordboxSimilarTracksSeeds,
  openBatchSimilarTracksDialogForSeeds
} from '@renderer/utils/similarTracksActions'
import { analyzeFingerprintsForPaths } from '@renderer/utils/fingerprintActions'
import { importCuratedArtistsFromPioneerSource } from '@renderer/composables/rekordboxDesktop/useImportCuratedArtists'
import {
  createDjLibraryCollectionNode,
  EXTERNAL_COLLECTION_PLAYLIST_ID
} from '@shared/djLibraryCollection'
import { openUsbSync } from './openUsbSync'
import { openUsbImport } from '@renderer/utils/openUsbImport'
import { driveImportTarget } from './groupPioneerDriveIcons'
import { openUsbCleanup } from './usbCleanup/openUsbCleanup'
import { openCompatibility } from './usbCompatibility/openCompatibility'
import {
  buildSourceBusyMenuItem,
  clearPioneerDriveFrkbAnalysis,
  openPioneerDriveHistory,
  showPioneerDriveContextMenu
} from './pioneerDriveContextMenu'
import type { ExternalDjSourceIcon } from './useExternalDjSourceIcons'
import type {
  PioneerDriveIcon,
  PioneerDriveItem,
  RekordboxDesktopIcon
} from './useRekordboxSourceIcons'
import type { IMenu, IPioneerPlaylistTreeNode, ISongInfo } from '../../../../../types/globals'

type WholeLibraryArtistImportBusySource = {
  sourceKind: 'desktop' | 'usb' | ExternalDjSourceIcon['kind']
  physicalSourceKey: string
  sourceName: string
}

type UseRekordboxSourceMenuActionsParams = {
  runtime: ReturnType<typeof useRuntimeStore>
  desktopLibraryIcon: Ref<RekordboxDesktopIcon | null>
  wholeLibraryArtistImportBusy: Ref<WholeLibraryArtistImportBusySource | null>
  isImportingDesktopLibraryIcon: ComputedRef<boolean>
  isWholeLibraryArtistImporting: () => boolean
  isImportingPioneerDriveIcon: (item: PioneerDriveItem) => boolean
  isEjectingPioneerDriveIcon: (item: PioneerDriveItem) => boolean
  buildWholeLibraryImportMenuItem: () => IMenu
  runWithWholeLibraryArtistImporting: <T>(
    source: WholeLibraryArtistImportBusySource,
    task: () => Promise<T>
  ) => Promise<T>
  getErrorMessage: (error: unknown, fallbackMessage: string) => string
  loadPioneerDriveTreeForMenu: (item: PioneerDriveIcon) => Promise<IPioneerPlaylistTreeNode[]>
  loadDesktopLibraryTreeForMenu: (
    icon: RekordboxDesktopIcon
  ) => Promise<{ treeNodes: IPioneerPlaylistTreeNode[]; rootPath: string }>
  importPioneerDriveWholeLibraryArtists: (item: PioneerDriveIcon) => Promise<void>
  importDesktopWholeLibraryArtists: () => Promise<void>
  ejectPioneerDriveIcon: (item: PioneerDriveItem) => Promise<void>
  refreshPioneerDriveIcons: (options?: { force?: boolean }) => Promise<void>
}

export function useRekordboxSourceMenuActions(params: UseRekordboxSourceMenuActionsParams) {
  const {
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
  } = params

  const openSimilarTracksForPioneerDriveIcon = async (item: PioneerDriveIcon) => {
    try {
      const treeNodes = await loadPioneerDriveTreeForMenu(item)
      const seeds = await collectRekordboxSimilarTracksSeeds({
        nodes: treeNodes,
        sourceKind: 'usb',
        sourceRootPath: item.path,
        sourceLibraryType: item.libraryType
      })
      await openBatchSimilarTracksDialogForSeeds(seeds)
    } catch (error) {
      await confirm({
        title: t('common.error'),
        content: [getErrorMessage(error, t('pioneer.loadTreeFailed'))],
        confirmShow: false
      })
    }
  }

  const openSimilarTracksForDesktopLibraryIcon = async (icon: RekordboxDesktopIcon) => {
    try {
      const { treeNodes, rootPath } = await loadDesktopLibraryTreeForMenu(icon)
      const seeds = await collectRekordboxSimilarTracksSeeds({
        nodes: treeNodes,
        sourceKind: 'desktop',
        sourceRootPath: rootPath,
        sourceLibraryType: 'masterDb'
      })
      await openBatchSimilarTracksDialogForSeeds(seeds)
    } catch (error) {
      await confirm({
        title: t('common.error'),
        content: [getErrorMessage(error, t('rekordboxDesktop.loadTreeFailed'))],
        confirmShow: false
      })
    }
  }

  // 共享：收集库内曲目(带进度) → 计算指纹并入库
  const runLibraryFingerprintScan = async (
    collectSeeds: (onProgress: (now: number, total: number) => void) => Promise<ISongInfo[]>,
    fallbackErrKey: string,
    origin: 'rekordboxLibrary' | 'playlist' = 'rekordboxLibrary'
  ) => {
    const progressId = `fpScan_${Date.now()}`
    let seeds: ISongInfo[]
    try {
      seeds = await collectSeeds((now, total) =>
        emitter.emit('renderer-progressSet', {
          id: progressId,
          titleKey: 'fingerprints.collectingLibraryTracks',
          now,
          total,
          isInitial: now === 0
        })
      )
    } catch (error) {
      emitter.emit('renderer-progressSet', { id: progressId, dismiss: true })
      await confirm({
        title: t('common.error'),
        content: [getErrorMessage(error, t(fallbackErrKey))],
        confirmShow: false
      })
      return
    }
    // 收集结束，先关掉收集进度条
    emitter.emit('renderer-progressSet', { id: progressId, dismiss: true })

    if (seeds.length === 0) {
      await confirm({
        title: t('dialog.hint'),
        content: [t('fingerprints.noTracksInLibrary')],
        confirmShow: false
      })
      return
    }

    // 指纹计算阶段：后端 addExistingFromPaths 会另开 import 组进度
    await analyzeFingerprintsForPaths(
      seeds.map((s) => s.filePath),
      { origin }
    )
  }

  const scanFingerprintsForDesktopLibraryIcon = (icon: RekordboxDesktopIcon) =>
    runLibraryFingerprintScan(async (onProgress) => {
      const { treeNodes, rootPath } = await loadDesktopLibraryTreeForMenu(icon)
      return collectRekordboxSimilarTracksSeeds({
        nodes: treeNodes,
        sourceKind: 'desktop',
        sourceRootPath: rootPath,
        sourceLibraryType: 'masterDb',
        onProgress
      })
    }, 'rekordboxDesktop.loadTreeFailed')

  const scanFingerprintsForPioneerDriveIcon = (item: PioneerDriveIcon) =>
    runLibraryFingerprintScan(async (onProgress) => {
      const treeNodes = await loadPioneerDriveTreeForMenu(item)
      return collectRekordboxSimilarTracksSeeds({
        nodes: treeNodes,
        sourceKind: 'usb',
        sourceRootPath: item.path,
        sourceLibraryType: item.libraryType,
        onProgress
      })
    }, 'pioneer.loadTreeFailed')

  const handlePioneerDriveContextmenu = async (event: MouseEvent, item: PioneerDriveItem) => {
    if (isEjectingPioneerDriveIcon(item)) return
    event.preventDefault()
    const result = await showPioneerDriveContextMenu(
      event,
      isImportingPioneerDriveIcon(item),
      buildWholeLibraryImportMenuItem(),
      item
    )
    if (result === 'cancel') return
    if (result.menuName === 'library.ejectUsbDrive') return ejectPioneerDriveIcon(item)
    if (result.menuName === 'tracks.importTracks') {
      const target = driveImportTarget(item)
      if (target) await openUsbImport(target)
      return
    }
    if (item.libraryType === 'blank') return
    if (result.menuName === 'pioneerUsb.manage') return openUsbSync(item, refreshPioneerDriveIcons)
    if (result.menuName === 'usbCleanup.title')
      return openUsbCleanup(item, refreshPioneerDriveIcons)
    if (result.menuName === 'usbCompatibility.title' && item.libraryType !== 'engineLibrary')
      return openCompatibility(
        { rootPath: item.path, usbUuid: item.usbUuid ?? '', libraryType: item.libraryType },
        item.tooltip
      )
    if (result.menuName === 'pioneer.viewHistory') {
      await openPioneerDriveHistory(runtime, item, () => loadPioneerDriveTreeForMenu(item))
      return
    }
    if (result.menuName === 'pioneer.importWholeLibraryArtistsToCurated') {
      await importPioneerDriveWholeLibraryArtists(item)
      return
    }
    if (result.menuName === 'similarTracks.menu') {
      await openSimilarTracksForPioneerDriveIcon(item)
      return
    }
    if (result.menuName === 'fingerprints.scanLibraryToFingerprint') {
      await scanFingerprintsForPioneerDriveIcon(item)
      return
    }
    if (result.menuName === 'pioneerUsb.clearFrkbAnalysis')
      return clearPioneerDriveFrkbAnalysis(item)
  }

  const isImportingExternalLibraryIcon = (icon: ExternalDjSourceIcon) =>
    wholeLibraryArtistImportBusy.value?.physicalSourceKey === icon.key

  const handleDesktopLibraryContextmenu = async (
    event: MouseEvent,
    external?: ExternalDjSourceIcon
  ) => {
    const icon = desktopLibraryIcon.value
    if (!external && !icon?.rootPath) return
    event.preventDefault()
    if (external?.legacyEngineVersion) return showLegacyEngineLibrary(external.legacyEngineVersion)
    const sourceBusy = external
      ? isImportingExternalLibraryIcon(external)
      : isImportingDesktopLibraryIcon.value
    const result = await rightClickMenu({
      menuArr: [
        [buildWholeLibraryImportMenuItem()],
        [
          buildSourceBusyMenuItem(
            'similarTracks.menu',
            sourceBusy,
            'pioneer.sourceReadingBusyReason'
          )
        ],
        [
          buildSourceBusyMenuItem(
            'fingerprints.scanLibraryToFingerprint',
            sourceBusy,
            'pioneer.sourceReadingBusyReason'
          )
        ]
      ],
      clickEvent: event
    })
    if (result === 'cancel') return
    if (external) {
      const sourceKind = external.kind,
        sourceRootPath = external.sourcePath
      const collect = (onProgress?: (now: number, total: number) => void) =>
        collectRekordboxSimilarTracksSeeds({
          nodes: [createDjLibraryCollectionNode(EXTERNAL_COLLECTION_PLAYLIST_ID)],
          sourceKind,
          sourceRootPath,
          onProgress
        })
      if (result.menuName === 'pioneer.importWholeLibraryArtistsToCurated') {
        const source = { sourceKind, physicalSourceKey: external.key, sourceName: external.tooltip }
        await importCuratedArtistsFromPioneerSource({
          scope: 'wholeLibrary',
          sourceKind,
          sourceRootPath,
          sourceName: external.tooltip,
          runWithBusy: (task) => runWithWholeLibraryArtistImporting(source, task),
          isBusy: isWholeLibraryArtistImporting
        })
      } else if (result.menuName === 'fingerprints.scanLibraryToFingerprint') {
        await runLibraryFingerprintScan(collect, 'pioneer.loadTreeFailed', 'playlist')
      } else if (result.menuName === 'similarTracks.menu') {
        try {
          await openBatchSimilarTracksDialogForSeeds(await collect())
        } catch (error) {
          await confirm({
            title: t('common.error'),
            content: [getErrorMessage(error, t('pioneer.loadTreeFailed'))],
            confirmShow: false
          })
        }
      }
      return
    }
    if (!icon) return
    if (result.menuName === 'pioneer.importWholeLibraryArtistsToCurated') {
      await importDesktopWholeLibraryArtists()
      return
    }
    if (result.menuName === 'similarTracks.menu') {
      await openSimilarTracksForDesktopLibraryIcon(icon)
      return
    }
    if (result.menuName === 'fingerprints.scanLibraryToFingerprint') {
      await scanFingerprintsForDesktopLibraryIcon(icon)
    }
  }

  return {
    isImportingExternalLibraryIcon,
    handlePioneerDriveContextmenu,
    handleDesktopLibraryContextmenu
  }
}
