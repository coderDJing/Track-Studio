import { isSavedSongFilterUuid } from '@renderer/stores/savedSongFilters'
import { computed, onUnmounted, ref, type ComputedRef, type ShallowRef } from 'vue'
import { type ISongsAreaPaneRuntimeState, useRuntimeStore } from '@renderer/stores/runtime'
import libraryUtils from '@renderer/utils/libraryUtils'
import { t } from '@renderer/utils/translate'
import confirm from '@renderer/components/confirmDialog'
import dropIntoDialog from '@renderer/components/dropIntoDialog'
import {
  MIXTAPE_DRAG_SESSION_MIME,
  buildMixtapeDragSessionText,
  type MixtapeDragSessionItem,
  type MixtapeDragSessionPayload,
  type MixtapeDragSessionPreview
} from '@shared/mixtapeDragSession'
import {
  buildMixtapeDragSessionItem,
  createMixtapeDragSessionToken
} from '@renderer/utils/mixtapeDragSession'
import type { ISongInfo } from '../../../../../../types/globals'
import { isNeteasePendingPath, isNeteasePreviewUrl } from '@shared/netease'
import { isQqVirtualTrackPath } from '@shared/qqMusic'
import { isNeteaseStoreCopyOnlySource } from '@renderer/utils/libraryTransfer'
import { useSongsAreaDragHint } from './useSongsAreaDragHint'
import { acceptsQqDrop, dropQqSelection, qqDragMime } from '@renderer/utils/qqMusic'
import { ICLOUD_DRAG_MIME, dropIcloudOnPlaylist } from '@renderer/utils/icloudDrag'
import { isSongCartDrag, setSongCartPaneInsert } from '@renderer/utils/songCart/songCartDragOut'
import {
  buildListTransferTarget,
  evaluatePlainDragOnList
} from '@renderer/utils/songCart/plainSongDragEvaluation'
import {
  handleSongsAreaCartDragOver,
  handleSongsAreaCartDrop,
  type SongsAreaCartContext
} from '@renderer/utils/songCart/songsAreaCartDrop'
import { RECYCLE_BIN_UUID } from '@shared/recycleBin'
import {
  handleRecycleBinDragOver,
  handleRecycleBinDrop
} from '@renderer/utils/songCart/recycleBinIconDrop'

type StartDragSongsOptions = {
  songFilePaths?: string[]
  sourceMixtapeItemIds?: string[]
  dragMode?: 'internal' | 'external'
  cartOnly?: boolean
}

type UseSongsAreaDragAndDropOptions = {
  songsAreaState: ISongsAreaPaneRuntimeState
  originalSongInfoArr: ShallowRef<ISongInfo[]>
  isMixtapeListView: ComputedRef<boolean>
  canReorderPlaylistTracks?: ComputedRef<boolean>
  handlePlaylistReorder?: (payload: {
    sourceItemIds: string[]
    targetIndex: number
  }) => Promise<void>
  getRowKey: (song: ISongInfo) => string
  resolveSelectedFilePaths: (keys?: string[]) => string[]
  activatePaneIfNeeded: () => void
  resolveCoreLibraryNameBySongListUUID: (uuid: string) => string
  startDragSongs: (
    songOrSongs: ISongInfo | ISongInfo[],
    sourceLibraryName: string,
    sourceSongListUUID: string,
    options?: StartDragSongsOptions
  ) => string[]
  scheduleDragCleanup: (delayMs?: number) => void
  handleDropToSongList: (targetSongListUUID: string, targetLibraryName: string) => Promise<string[]>
  openSongList: () => Promise<void>
  applyFiltersAndSorting: () => void
}

export const useSongsAreaDragAndDrop = (options: UseSongsAreaDragAndDropOptions) => {
  const runtime = useRuntimeStore()
  const { dragHintVisible, showDragHint, hideDragHint } = useSongsAreaDragHint()
  const paneDropHover = ref(false)
  const paneDropHoverMode = ref<'internal' | 'external' | ''>('')
  const clipboardHintVisible = ref(false)
  const clipboardHintText = ref('')
  const isAltPressed = ref(false)
  const isCtrlPressed = ref(false)

  let paneDropEnterDepth = 0
  let clipboardHintTimer: ReturnType<typeof setTimeout> | null = null
  let modifierKeyCleanup: (() => void) | null = null

  const showClipboardHint = (message: string) => {
    clipboardHintText.value = message
    clipboardHintVisible.value = true
    if (clipboardHintTimer) {
      clearTimeout(clipboardHintTimer)
    }
    clipboardHintTimer = setTimeout(() => {
      clipboardHintVisible.value = false
    }, 2000)
  }

  const handleClipboardHint = (payload?: { action?: 'copy' | 'cut'; message?: string }) => {
    const message = payload?.message
    if (message) {
      showClipboardHint(message)
      return
    }
    const action = payload?.action
    if (action === 'cut') {
      showClipboardHint(t('tracks.clipboardCutSuccess'))
      return
    }
    if (action === 'copy') {
      showClipboardHint(t('tracks.clipboardCopySuccess'))
    }
  }

  const attachModifierKeyListeners = () => {
    if (modifierKeyCleanup) return
    const updateModifierState = (event: KeyboardEvent) => {
      isAltPressed.value = event.altKey
      isCtrlPressed.value = event.ctrlKey
    }
    const onKeyDown = (event: KeyboardEvent) => {
      updateModifierState(event)
    }
    const onKeyUp = (event: KeyboardEvent) => {
      updateModifierState(event)
    }
    const onBlur = () => {
      isAltPressed.value = false
      isCtrlPressed.value = false
      resetPaneDropHover()
      if (options.songsAreaState.songListUUID) {
        setSongCartPaneInsert(options.songsAreaState.songListUUID, null)
      }
    }
    const onGlobalDragFinish = () => {
      resetPaneDropHover()
      if (options.songsAreaState.songListUUID) {
        setSongCartPaneInsert(options.songsAreaState.songListUUID, null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    window.addEventListener('dragend', onGlobalDragFinish, true)
    window.addEventListener('drop', onGlobalDragFinish)
    modifierKeyCleanup = () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('dragend', onGlobalDragFinish, true)
      window.removeEventListener('drop', onGlobalDragFinish)
    }
  }

  const resetPaneDropHover = () => {
    paneDropHover.value = false
    paneDropHoverMode.value = ''
    paneDropEnterDepth = 0
  }

  const isInternalSongDragEvent = (event: DragEvent) =>
    runtime.songDragActive ||
    runtime.draggingSongFilePaths.length > 0 ||
    event.dataTransfer?.types?.includes('application/x-song-drag')

  const isExternalFileDragEvent = (event: DragEvent) => {
    const types = event.dataTransfer?.types
    if (types?.includes('Files')) return true
    const items = event.dataTransfer?.items
    if (!items || items.length === 0) return false
    return Array.from(items).some((item) => item.kind === 'file')
  }

  const isPlainSongListDropTarget = computed(
    () =>
      libraryUtils.getLibraryTreeByUUID(options.songsAreaState.songListUUID)?.type === 'songList'
  )

  const shouldBlockParentDropZone = computed(() => runtime.songsAreaPanels.splitEnabled)
  const isQqDrag = (event: DragEvent) => event.dataTransfer?.types.includes(qqDragMime)
  const isIcloudDrag = (event: DragEvent) => event.dataTransfer?.types.includes(ICLOUD_DRAG_MIME)
  const resolveQqDrop = () => {
    const uuid = options.songsAreaState.songListUUID
    const library = options.resolveCoreLibraryNameBySongListUUID(uuid)
    const type = libraryUtils.getLibraryTreeByUUID(uuid)?.type
    return acceptsQqDrop(library, type) ? { uuid, library, type } : null
  }
  const resolveIcloudDrop = () => {
    const uuid = options.songsAreaState.songListUUID
    const library = options.resolveCoreLibraryNameBySongListUUID(uuid)
    const type = libraryUtils.getLibraryTreeByUUID(uuid)?.type
    return type === 'songList' && (library === 'FilterLibrary' || library === 'CuratedLibrary')
      ? { uuid, library, type }
      : null
  }
  const resolvePlainPaneTransfer = () => {
    const uuid = options.songsAreaState.songListUUID
    const node = libraryUtils.getLibraryTreeByUUID(uuid)
    const target = buildListTransferTarget(uuid, node?.type, node?.dirName || '')
    return evaluatePlainDragOnList(runtime, target)
  }

  const acceptPaneDrag = (
    event: DragEvent
  ): { accepted: boolean; mode: 'internal' | 'external' | ''; dropEffect?: 'copy' | 'move' } => {
    if (isQqDrag(event)) {
      const target = resolveQqDrop()
      return { accepted: Boolean(target), mode: target ? 'internal' : '', dropEffect: 'copy' }
    }
    if (isIcloudDrag(event)) {
      const target = resolveIcloudDrop()
      return { accepted: Boolean(target), mode: target ? 'internal' : '', dropEffect: 'copy' }
    }
    if (isInternalSongDragEvent(event)) {
      if (runtime.dragTableHeader) {
        return { accepted: shouldBlockParentDropZone.value, mode: '' }
      }
      const check = resolvePlainPaneTransfer()
      if (!check.allowed || check.dropEffect === 'none') {
        return { accepted: shouldBlockParentDropZone.value, mode: '' }
      }
      return { accepted: true, mode: 'internal', dropEffect: check.dropEffect }
    }
    if (isExternalFileDragEvent(event)) {
      if (!isPlainSongListDropTarget.value) {
        return { accepted: shouldBlockParentDropZone.value, mode: '' }
      }
      return { accepted: true, mode: 'external', dropEffect: 'copy' }
    }
    return { accepted: false, mode: '' }
  }

  const createCartContext = (): SongsAreaCartContext => ({
    songsAreaState: options.songsAreaState,
    isMixtapeListView: () => options.isMixtapeListView.value,
    canReorderPlaylistTracks: () => Boolean(options.canReorderPlaylistTracks?.value),
    getRowKey: options.getRowKey,
    openSongList: options.openSongList,
    reorderPlaylist: async (payload) => {
      if (options.handlePlaylistReorder) await options.handlePlaylistReorder(payload)
    },
    reorderMixtape: handleMixtapeReorder
  })

  const handlePaneDragEnter = (event: DragEvent) => {
    if (isSongCartDrag()) {
      event.stopPropagation()
      const accepted = handleSongsAreaCartDragOver(event, createCartContext())
      paneDropEnterDepth += 1
      paneDropHover.value = accepted
      paneDropHoverMode.value = accepted ? 'internal' : ''
      return
    }
    if (
      options.songsAreaState.songListUUID === RECYCLE_BIN_UUID &&
      isInternalSongDragEvent(event)
    ) {
      const accepted = handleRecycleBinDragOver(event)
      paneDropEnterDepth += 1
      paneDropHover.value = accepted
      paneDropHoverMode.value = accepted ? 'internal' : ''
      return
    }
    if (isSavedSongFilterUuid(options.songsAreaState.songListUUID)) return
    const { accepted, mode } = acceptPaneDrag(event)
    if (!accepted) return
    event.preventDefault()
    event.stopPropagation()
    paneDropEnterDepth += 1
    paneDropHover.value = mode !== ''
    paneDropHoverMode.value = mode
  }

  const handlePaneDragOver = (event: DragEvent) => {
    if (isSongCartDrag()) {
      event.stopPropagation()
      const accepted = handleSongsAreaCartDragOver(event, createCartContext())
      if (accepted) options.activatePaneIfNeeded()
      paneDropHover.value = accepted
      paneDropHoverMode.value = accepted ? 'internal' : ''
      return
    }
    if (
      options.songsAreaState.songListUUID === RECYCLE_BIN_UUID &&
      isInternalSongDragEvent(event)
    ) {
      const accepted = handleRecycleBinDragOver(event)
      paneDropHover.value = accepted
      paneDropHoverMode.value = accepted ? 'internal' : ''
      return
    }
    if (isSavedSongFilterUuid(options.songsAreaState.songListUUID)) return
    const { accepted, mode, dropEffect } = acceptPaneDrag(event)
    if (!accepted) return
    event.preventDefault()
    event.stopPropagation()
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = mode ? dropEffect || 'copy' : 'none'
    }
    if (mode) {
      options.activatePaneIfNeeded()
    }
    paneDropHover.value = mode !== ''
    paneDropHoverMode.value = mode
  }

  const handlePaneDragLeave = (event: DragEvent) => {
    if (isSongCartDrag()) {
      event.stopPropagation()
      paneDropEnterDepth = Math.max(0, paneDropEnterDepth - 1)
      if (paneDropEnterDepth === 0) {
        resetPaneDropHover()
        setSongCartPaneInsert(options.songsAreaState.songListUUID, null)
      }
      return
    }
    if (
      options.songsAreaState.songListUUID === RECYCLE_BIN_UUID &&
      isInternalSongDragEvent(event)
    ) {
      event.stopPropagation()
      paneDropEnterDepth = Math.max(0, paneDropEnterDepth - 1)
      if (paneDropEnterDepth === 0) resetPaneDropHover()
      return
    }
    const { accepted } = acceptPaneDrag(event)
    if (!accepted) {
      if (paneDropHover.value || paneDropEnterDepth > 0) {
        const current = event.currentTarget
        const related = event.relatedTarget
        if (!(current instanceof Node && related instanceof Node && current.contains(related))) {
          resetPaneDropHover()
        }
      }
      return
    }
    event.stopPropagation()
    paneDropEnterDepth = Math.max(0, paneDropEnterDepth - 1)
    if (paneDropEnterDepth === 0) {
      resetPaneDropHover()
    }
  }

  const handlePaneDrop = async (event: DragEvent) => {
    if (isSongCartDrag()) {
      resetPaneDropHover()
      options.activatePaneIfNeeded()
      await handleSongsAreaCartDrop(event, createCartContext())
      setSongCartPaneInsert(options.songsAreaState.songListUUID, null)
      return
    }
    if (
      options.songsAreaState.songListUUID === RECYCLE_BIN_UUID &&
      isInternalSongDragEvent(event)
    ) {
      resetPaneDropHover()
      await handleRecycleBinDrop(event)
      return
    }
    if (isSavedSongFilterUuid(options.songsAreaState.songListUUID)) return
    const { accepted, mode } = acceptPaneDrag(event)
    if (!accepted) return
    event.preventDefault()
    event.stopPropagation()
    resetPaneDropHover()
    if (!mode) return
    options.activatePaneIfNeeded()

    if (isQqDrag(event)) {
      const target = resolveQqDrop()
      if (target) await dropQqSelection(event, target.library, target.uuid, target.type)
      return
    }
    if (isIcloudDrag(event)) {
      const target = resolveIcloudDrop()
      if (target) await dropIcloudOnPlaylist(event, target.uuid, target.type, target.library)
      return
    }

    if (mode === 'internal') {
      const sourceSongListUUID = runtime.dragSourceSongListUUID
      const targetSongListUUID = options.songsAreaState.songListUUID
      if (!targetSongListUUID || !sourceSongListUUID || sourceSongListUUID === targetSongListUUID) {
        return
      }
      try {
        const movedSongPaths = await options.handleDropToSongList(
          targetSongListUUID,
          runtime.libraryAreaSelected
        )
        if (movedSongPaths.length > 0) {
          await options.openSongList()
        }
      } catch (error) {
        console.error('[songsArea] drop to songList failed', error)
      }
      return
    }

    if (event.dataTransfer === null || !options.songsAreaState.songListUUID) return
    const targetSongListUuid = options.songsAreaState.songListUUID
    const filePaths = Array.from(event.dataTransfer.files)
      .map((item) => window.api.showFilesPath(item))
      .filter((item): item is string => typeof item === 'string' && item.length > 0)
    if (!filePaths.length) return
    const libraryName = options.resolveCoreLibraryNameBySongListUUID(targetSongListUuid)
    if (!libraryName) return
    if (runtime.isProgressing) {
      await confirm({
        title: t('dialog.hint'),
        content: [t('import.waitForTask')],
        confirmShow: false
      })
      return
    }
    const result = await dropIntoDialog({
      songListUuid: targetSongListUuid,
      libraryName
    })
    if (result === 'cancel') return
    if (runtime.isProgressing) {
      await confirm({
        title: t('dialog.hint'),
        content: [t('import.waitForTask')],
        confirmShow: false
      })
      return
    }
    runtime.importingSongListUUID = result.importingSongListUUID
    runtime.isProgressing = true
    window.electron.ipcRenderer.send('startImportSongs', {
      filePaths,
      songListPath: result.songListPath,
      isDeleteSourceFile: result.isDeleteSourceFile,
      isComparisonSongFingerprint: result.isComparisonSongFingerprint,
      isPushSongFingerprintLibrary: result.isPushSongFingerprintLibrary,
      deduplicateMode: result.deduplicateMode,
      songListUUID: result.importingSongListUUID
    })
  }

  const isMacPlatform = computed(() => runtime.setting.platform === 'darwin')
  const dragHintModifier = computed(() =>
    isMacPlatform.value ? t('tracks.dragHintModifierOption') : t('tracks.dragHintModifierCtrl')
  )
  const dragHintTarget = computed(() =>
    isMacPlatform.value ? t('tracks.dragHintTargetFinder') : t('tracks.dragHintTargetExplorer')
  )
  const dragHintTitle = computed(() => t('tracks.dragHintInternalTitle'))
  const dragHintDesc = computed(() =>
    t('tracks.dragHintInternalSub', {
      modifier: dragHintModifier.value,
      target: dragHintTarget.value
    })
  )

  let activeMixtapeDragSessionToken = ''

  const cancelActiveMixtapeDragSession = (delayMs = 0) => {
    if (!activeMixtapeDragSessionToken) return
    const token = activeMixtapeDragSessionToken
    activeMixtapeDragSessionToken = ''
    if (delayMs > 0) {
      setTimeout(() => {
        window.electron.ipcRenderer.send('mixtape-drag-session:cancel', token)
      }, delayMs)
      return
    }
    window.electron.ipcRenderer.send('mixtape-drag-session:cancel', token)
  }

  const resolveSelectedSongsInVisibleOrder = (
    selectedKeys: string[],
    fallbackSong: ISongInfo,
    keyResolver: (song: ISongInfo) => string
  ) => {
    const selectedSet = new Set(selectedKeys.filter(Boolean))
    const visibleSongs = options.songsAreaState.songInfoArr.filter((item) =>
      selectedSet.has(keyResolver(item))
    )
    if (visibleSongs.length > 0) return visibleSongs
    return fallbackSong?.filePath ? [fallbackSong] : []
  }

  const registerMixtapeDragSession = (
    event: DragEvent,
    items: MixtapeDragSessionItem[],
    sourceSongListUUID: string
  ) => {
    const normalizedItems = items.filter((item) => item.filePath)
    if (!normalizedItems.length) return
    cancelActiveMixtapeDragSession()
    const token = createMixtapeDragSessionToken()
    const payload: MixtapeDragSessionPayload = {
      token,
      sourceSongListUUID,
      items: normalizedItems
    }
    const preview: MixtapeDragSessionPreview = {
      token,
      sourceSongListUUID,
      itemCount: normalizedItems.length
    }
    activeMixtapeDragSessionToken = token
    window.electron.ipcRenderer.send('mixtape-drag-session:create', payload)
    if (!event.dataTransfer) return
    try {
      event.dataTransfer.setData(MIXTAPE_DRAG_SESSION_MIME, JSON.stringify(preview))
      event.dataTransfer.setData('text/plain', buildMixtapeDragSessionText(token))
    } catch {}
  }

  const handleSongDragStart = (event: DragEvent, song: ISongInfo) => {
    if (!options.songsAreaState.songListUUID) return
    if (isSavedSongFilterUuid(options.songsAreaState.songListUUID)) {
      const rowKey = options.getRowKey(song)
      const isSelected = options.songsAreaState.selectedSongFilePath.includes(rowKey)
      if (!isSelected || options.songsAreaState.selectedSongFilePath.length === 0) {
        options.songsAreaState.selectedSongFilePath = [rowKey]
      }
      const selectedKeysSnapshot = options.songsAreaState.selectedSongFilePath.length
        ? [...options.songsAreaState.selectedSongFilePath]
        : [rowKey]
      const selectedSongs = resolveSelectedSongsInVisibleOrder(
        selectedKeysSnapshot,
        song,
        options.getRowKey
      )
      const songFilePaths = selectedSongs.map((item) => item.filePath).filter(Boolean)
      if (!songFilePaths.length) {
        event.preventDefault()
        return
      }
      const sourceMixtapeItemIds = selectedSongs
        .map((item) => String(item.mixtapeItemId || '').trim())
        .filter(Boolean)
      options.startDragSongs(
        selectedSongs.length > 1 ? selectedSongs : song,
        runtime.libraryAreaSelected,
        options.songsAreaState.songListUUID,
        {
          songFilePaths,
          ...(sourceMixtapeItemIds.length > 0 ? { sourceMixtapeItemIds } : {})
        }
      )
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'copyMove'
        event.dataTransfer.setData(
          'application/x-song-drag',
          JSON.stringify({
            type: 'song',
            paths: [...runtime.draggingSongFilePaths],
            sourceLibraryName: runtime.libraryAreaSelected,
            sourceSongListUUID: options.songsAreaState.songListUUID
          })
        )
      }
      return
    }
    // 网易云歌单里的曲目在盘上没有文件。内部拖到 SET 会先入单再后台下载；
    // 拖到筛选库 / 精选库 / 混音库，或按修饰键往外拖，仍然先拦住并提示。
    const rowKey = options.getRowKey(song)
    const isSelected = options.songsAreaState.selectedSongFilePath.includes(rowKey)

    if (!isSelected || options.songsAreaState.selectedSongFilePath.length === 0) {
      options.songsAreaState.selectedSongFilePath = [rowKey]
    }

    const selectedKeysSnapshot = options.songsAreaState.selectedSongFilePath.length
      ? [...options.songsAreaState.selectedSongFilePath]
      : [rowKey]
    const songFilePaths = options.resolveSelectedFilePaths(selectedKeysSnapshot)
    const isStreamOnlyDrag =
      isNeteasePreviewUrl(song.filePath) ||
      isNeteasePendingPath(song.filePath) ||
      songFilePaths.some(
        (filePath) => isNeteasePreviewUrl(filePath) || isNeteasePendingPath(filePath)
      )

    const hasExternalModifier = isMacPlatform.value
      ? event.altKey ||
        isAltPressed.value ||
        (typeof event.getModifierState === 'function' && event.getModifierState('Alt'))
      : event.ctrlKey ||
        isCtrlPressed.value ||
        (typeof event.getModifierState === 'function' && event.getModifierState('Control'))

    if (hasExternalModifier) {
      if (isQqVirtualTrackPath(song.filePath) || songFilePaths.some(isQqVirtualTrackPath)) {
        event.preventDefault()
        showClipboardHint(t('qqMusic.externalDragRequiresDownload'))
        return
      }
      if (isStreamOnlyDrag) {
        event.preventDefault()
        showClipboardHint(t('netease.streamOnlyDragHint'))
        return
      }
      cancelActiveMixtapeDragSession()
      options.startDragSongs(
        song,
        runtime.libraryAreaSelected,
        options.songsAreaState.songListUUID,
        {
          songFilePaths,
          dragMode: 'external'
        }
      )
      hideDragHint()
      event.preventDefault()
      window.electron.ipcRenderer.send('startExternalSongDrag', {
        filePaths: songFilePaths
      })
      options.scheduleDragCleanup(30000)
      return
    }

    if (options.isMixtapeListView.value) {
      const listUuid = options.songsAreaState.songListUUID
      const selectedSet = new Set(selectedKeysSnapshot)
      const selectedSongs = options.songsAreaState.songInfoArr.filter(
        (item) => !!item.mixtapeItemId && selectedSet.has(item.mixtapeItemId)
      )
      const selectedItemIds = selectedSongs
        .map((item) => item.mixtapeItemId)
        .filter((id): id is string => typeof id === 'string' && id.length > 0)
      const selectedSongFilePaths = selectedSongs
        .map((item) => item.filePath)
        .filter((path): path is string => typeof path === 'string' && path.length > 0)
      const fallbackId =
        typeof song.mixtapeItemId === 'string' && song.mixtapeItemId.length > 0
          ? [song.mixtapeItemId]
          : []
      const fallbackSongPath =
        typeof song.filePath === 'string' && song.filePath.length > 0 ? [song.filePath] : []
      const itemIds = selectedItemIds.length > 0 ? selectedItemIds : fallbackId
      const dragSongFilePaths =
        selectedSongFilePaths.length > 0 ? selectedSongFilePaths : fallbackSongPath
      if (!listUuid || itemIds.length === 0) return
      const originPathSnapshot = libraryUtils.buildDisplayPathByUuid(listUuid)
      const dragSessionSongs = selectedSongs.length > 0 ? selectedSongs : [song]
      const dragSessionItems = dragSessionSongs
        .map((item) =>
          buildMixtapeDragSessionItem({
            song: item,
            filePath: item.filePath,
            originPathSnapshot,
            sourceSongListUUID: listUuid,
            sourceItemId:
              typeof item.mixtapeItemId === 'string' && item.mixtapeItemId.trim()
                ? item.mixtapeItemId.trim()
                : undefined
          })
        )
        .filter((item): item is NonNullable<typeof item> => item !== null)
      showDragHint()
      options.startDragSongs(
        song,
        runtime.libraryAreaSelected,
        options.songsAreaState.songListUUID,
        {
          songFilePaths: dragSongFilePaths,
          sourceMixtapeItemIds: itemIds
        }
      )
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'copyMove'
        event.dataTransfer.setData(
          'application/x-mixtape-reorder',
          JSON.stringify({
            sourceSongListUUID: listUuid,
            itemIds
          })
        )
        event.dataTransfer.setData(
          'application/x-song-drag',
          JSON.stringify({
            type: 'song',
            paths: [...runtime.draggingSongFilePaths],
            sourceLibraryName: runtime.libraryAreaSelected,
            sourceSongListUUID: options.songsAreaState.songListUUID,
            sourceMixtapeItemIds: itemIds
          })
        )
      }
      registerMixtapeDragSession(event, dragSessionItems, listUuid)
      return
    }

    const originPathSnapshot = libraryUtils.buildDisplayPathByUuid(
      options.songsAreaState.songListUUID
    )
    const dragSessionSongs = resolveSelectedSongsInVisibleOrder(
      selectedKeysSnapshot,
      song,
      (item) => options.getRowKey(item)
    )
    const dragSessionItems = dragSessionSongs
      .map((item) =>
        buildMixtapeDragSessionItem({
          song: item,
          filePath: item.filePath,
          originPathSnapshot,
          sourceSongListUUID: options.songsAreaState.songListUUID
        })
      )
      .filter((item): item is NonNullable<typeof item> => item !== null)
    showDragHint()
    options.startDragSongs(
      song.setItemId ? dragSessionSongs : song,
      runtime.libraryAreaSelected,
      options.songsAreaState.songListUUID,
      {
        songFilePaths
      }
    )
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = isNeteaseStoreCopyOnlySource(
        options.songsAreaState.songListUUID
      )
        ? 'copy'
        : 'copyMove'
      event.dataTransfer.setData(
        'application/x-song-drag',
        JSON.stringify({
          type: 'song',
          paths: [...runtime.draggingSongFilePaths],
          sourceLibraryName: runtime.libraryAreaSelected,
          sourceSongListUUID: options.songsAreaState.songListUUID
        })
      )
    }
    registerMixtapeDragSession(event, dragSessionItems, options.songsAreaState.songListUUID)
  }

  const handleSongDragEnd = () => {
    cancelActiveMixtapeDragSession(2000)
    runtime.songDragSuppressClickUntilMs = Date.now() + 450
    resetPaneDropHover()
    hideDragHint()
    options.scheduleDragCleanup()
  }

  const handleMixtapeReorder = async (payload: {
    sourceItemIds: string[]
    targetIndex: number
  }) => {
    if (!options.isMixtapeListView.value) return
    const sourceItemIds = Array.isArray(payload?.sourceItemIds) ? payload.sourceItemIds : []
    if (!sourceItemIds.length) return
    const sourceSet = new Set(sourceItemIds)
    const current = [...options.originalSongInfoArr.value]
    if (!current.length) return
    const moving = current.filter((item) => sourceSet.has(item.mixtapeItemId || ''))
    if (!moving.length) return
    const remaining = current.filter((item) => !sourceSet.has(item.mixtapeItemId || ''))
    const targetIndex =
      typeof payload?.targetIndex === 'number' && Number.isFinite(payload.targetIndex)
        ? payload.targetIndex
        : current.length
    let insertIndex: number
    if (targetIndex <= 0) {
      insertIndex = 0
    } else if (targetIndex >= current.length) {
      insertIndex = remaining.length
    } else {
      const movingBefore = current
        .slice(0, Math.min(targetIndex, current.length))
        .filter((item) => sourceSet.has(item.mixtapeItemId || '')).length
      insertIndex = Math.max(0, Math.min(remaining.length, targetIndex - movingBefore))
    }
    const next = [...remaining.slice(0, insertIndex), ...moving, ...remaining.slice(insertIndex)]
    const beforeIds = current.map((item) => item.mixtapeItemId || '')
    const orderedIds = next.map((item) => item.mixtapeItemId || '')
    if (beforeIds.includes('') || orderedIds.every((id, i) => id === beforeIds[i])) return
    const playlistId = options.songsAreaState.songListUUID
    try {
      const { orderMixtapeFromLibrary } =
        await import('@renderer/composables/mixtape/orderMixtapeFromLibrary')
      await orderMixtapeFromLibrary(playlistId, beforeIds, orderedIds, sourceItemIds)
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      const key = message.includes('MIXTAPE_ORDER_LOCKED')
        ? 'mixtape.transitionSize.locked'
        : message.includes('MIXTAPE_ORDER_TEMPO')
          ? 'mixtape.harmonicOrder.tempo'
          : 'mixtape.studio.orderFailed'
      const { default: confirm } = await import('@renderer/components/confirmDialog')
      await confirm({ title: t('dialog.hint'), content: [t(key)], confirmShow: false })
    }
  }

  attachModifierKeyListeners()

  onUnmounted(() => {
    resetPaneDropHover()
    if (options.songsAreaState.songListUUID) {
      setSongCartPaneInsert(options.songsAreaState.songListUUID, null)
    }
    if (clipboardHintTimer) {
      clearTimeout(clipboardHintTimer)
      clipboardHintTimer = null
    }
    if (modifierKeyCleanup) {
      modifierKeyCleanup()
      modifierKeyCleanup = null
    }
  })

  return {
    dragHintVisible,
    dragHintTitle,
    dragHintDesc,
    paneDropHover,
    paneDropHoverMode,
    clipboardHintVisible,
    clipboardHintText,
    handleClipboardHint,
    handlePaneDragEnter,
    handlePaneDragOver,
    handlePaneDragLeave,
    handlePaneDrop,
    handleSongDragStart,
    handleSongDragEnd,
    handleMixtapeReorder
  }
}
