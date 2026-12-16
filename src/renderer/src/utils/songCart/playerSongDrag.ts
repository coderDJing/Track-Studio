import type { ISongInfo } from 'src/types/globals'
import { ICLOUD_DRAG_MIME } from '@shared/icloudLibrary'
import {
  MIXTAPE_DRAG_SESSION_MIME,
  buildMixtapeDragSessionText,
  type MixtapeDragSessionPayload,
  type MixtapeDragSessionPreview
} from '@shared/mixtapeDragSession'
import { isNeteasePendingPath, isNeteasePreviewUrl } from '@shared/netease'
import { isQqPlaylistUuid, isQqVirtualTrackPath } from '@shared/qqMusic'
import { useRuntimeStore } from '@renderer/stores/runtime'
import libraryUtils from '@renderer/utils/libraryUtils'
import {
  clearFloatingGhost,
  extractFileBaseName,
  hideNativeDragImage,
  startTrackFloatingGhost
} from '@renderer/utils/floatingDragGhost'
import {
  buildMixtapeDragSessionItem,
  createMixtapeDragSessionToken
} from '@renderer/utils/mixtapeDragSession'
import { isExternalDjPlaybackSource } from '@renderer/utils/externalDjPlaybackSource'
import { isNeteaseStoreCopyOnlySource } from '@renderer/utils/libraryTransfer'
import { qqDeckDrag, qqDragMime, qqDropTarget } from '@renderer/utils/qqMusic'
import { icloudSongDragging } from '@renderer/utils/icloudLibrary'
import { resolveCoreLibraryNameByUuid } from './songCartOrigin'

export type PlayerDragOriginDeck = 'browser' | 'top' | 'bottom'

type StartPlayerSongDragOptions = {
  event: DragEvent
  song: ISongInfo | null | undefined
  sourceSongListUUID: string
  sourceSongListData?: ISongInfo[]
  originDeck: PlayerDragOriginDeck
  sourceElement?: HTMLElement | null
}

let activeMixtapeSessionToken = ''
let cleanupTimer: ReturnType<typeof setTimeout> | null = null
let activeOriginDeck: PlayerDragOriginDeck | '' = ''
let dragSessionToken = 0
let windowListenersAttached = false

const clearPlayerRuntimeDragState = (runtime: ReturnType<typeof useRuntimeStore>) => {
  icloudSongDragging.value = false
  qqDeckDrag.value = null
  qqDropTarget.value = ''
  runtime.externalLibraryDrag = null
  runtime.songDragActive = false
  runtime.songDragMode = ''
  runtime.draggingSongFilePaths = []
  runtime.draggingPrimarySong = null
  runtime.dragSourceSongListUUID = ''
  runtime.dragSourceMixtapeItemIds = []
  runtime.songDragCartOnly = false
  runtime.songDragOriginDeck = ''
}

const detachPlayerDragWindowListeners = () => {
  if (!windowListenersAttached) return
  windowListenersAttached = false
  if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
    window.removeEventListener('dragend', onWindowPlayerDragEnd, true)
    window.removeEventListener('blur', onWindowPlayerDragEnd)
  }
}

const onWindowPlayerDragEnd = () => {
  endPlayerSongDrag()
}

const attachPlayerDragWindowListeners = () => {
  if (windowListenersAttached) return
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    windowListenersAttached = true
    window.addEventListener('dragend', onWindowPlayerDragEnd, true)
    window.addEventListener('blur', onWindowPlayerDragEnd)
  }
}

const cancelMixtapeSession = (delayMs = 0) => {
  if (!activeMixtapeSessionToken) return
  const token = activeMixtapeSessionToken
  activeMixtapeSessionToken = ''
  const send = () => window.electron.ipcRenderer.send('mixtape-drag-session:cancel', token)
  if (delayMs > 0) setTimeout(send, delayMs)
  else send()
}

/**
 * 从主播放器 / 双轨 Deck / 编辑模式拖出当前曲目。
 * 写入和原歌曲列表一致的拖拽协议，因此既可以投进购物车，也可以直接拖到歌单、Set、
 * Mixtape、另一个 Deck、回收站图标或系统资源管理器。
 */
export const startPlayerSongDrag = ({
  event,
  song,
  sourceSongListUUID,
  sourceSongListData,
  originDeck,
  sourceElement
}: StartPlayerSongDragOptions): boolean => {
  if (!song?.filePath || !event.dataTransfer) {
    event.preventDefault()
    return false
  }
  const runtime = useRuntimeStore()
  const listUuid = String(song.savedFilterSourceUuid || sourceSongListUUID || '').trim()
  const isMac = runtime.setting.platform === 'darwin'
  const hasExternalModifier = isMac ? event.altKey : event.ctrlKey

  if (hasExternalModifier) {
    const filePath = String(song.neteaseLocalPath || song.filePath || '').trim()
    const canExternalDrag =
      Boolean(filePath) &&
      !song.icloudOrigin &&
      !isQqVirtualTrackPath(filePath) &&
      !isNeteasePreviewUrl(filePath) &&
      !isNeteasePendingPath(filePath)
    event.preventDefault()
    if (canExternalDrag) {
      window.electron.ipcRenderer.send('startExternalSongDrag', { filePaths: [filePath] })
    }
    return canExternalDrag
  }

  if (cleanupTimer) {
    clearTimeout(cleanupTimer)
    cleanupTimer = null
  }
  cancelMixtapeSession()
  clearPlayerRuntimeDragState(runtime)
  dragSessionToken += 1
  activeOriginDeck = originDeck
  attachPlayerDragWindowListeners()

  // iCloud 曲目
  if (song.icloudOrigin) {
    icloudSongDragging.value = true
    event.dataTransfer.effectAllowed = 'copy'
    event.dataTransfer.setData(
      ICLOUD_DRAG_MIME,
      JSON.stringify({
        version: 1,
        rootToken: song.icloudOrigin.rootToken,
        paths: [song.icloudOrigin.relativePath]
      })
    )
    runtime.songDragOriginDeck = originDeck
    startTrackFloatingGhost(event, {
      title: String(song.title || '').trim() || extractFileBaseName(song.filePath),
      artist: String(song.artist || '').trim(),
      techText: [song.bpm ? Math.round(song.bpm) : '', song.key || ''].filter(Boolean).join(' · '),
      count: 1,
      sourceElement
    })
    if (event.isTrusted) hideNativeDragImage(event)
    return true
  }

  // QQ 音乐曲目
  if (song.qqMusicOrigin && isQqPlaylistUuid(listUuid)) {
    const playlistId = song.qqMusicOrigin.id || listUuid.replace(/^qq-music:/, '')
    event.dataTransfer.clearData()
    event.dataTransfer.effectAllowed = 'copy'
    event.dataTransfer.setData(
      qqDragMime,
      JSON.stringify({ playlistId, mids: [song.qqMusicOrigin.mid] })
    )
    qqDropTarget.value = ''
    qqDeckDrag.value = {
      song: { ...song },
      sourceSongListUUID: listUuid,
      sourceSongListData: sourceSongListData?.length ? [...sourceSongListData] : [{ ...song }]
    }
    runtime.songDragOriginDeck = originDeck
    startTrackFloatingGhost(event, {
      title: String(song.title || '').trim() || extractFileBaseName(song.filePath),
      artist: String(song.artist || '').trim(),
      techText: [song.bpm ? Math.round(song.bpm) : '', song.key || ''].filter(Boolean).join(' · '),
      count: 1,
      sourceElement
    })
    if (event.isTrusted) hideNativeDragImage(event)
    return true
  }

  const isDjSource = isExternalDjPlaybackSource(listUuid, song) || Boolean(song.externalLibraryKind)
  const sourceLibraryName = isDjSource
    ? 'PioneerDeviceLibrary'
    : resolveCoreLibraryNameByUuid(listUuid) || runtime.libraryAreaSelected
  const mixtapeItemIds =
    !isDjSource && typeof song.mixtapeItemId === 'string' && song.mixtapeItemId.trim()
      ? [song.mixtapeItemId.trim()]
      : []

  runtime.externalLibraryDrag = isDjSource
    ? {
        playlist: sourceSongListData?.length ? [...sourceSongListData] : [{ ...song }],
        selected: [{ ...song }],
        primarySong: { ...song }
      }
    : null
  runtime.songDragActive = true
  runtime.songDragMode = 'internal'
  runtime.draggingSongFilePaths = [song.filePath]
  runtime.draggingPrimarySong = { ...song }
  runtime.dragSourceSongListUUID = listUuid
  runtime.dragSourceMixtapeItemIds = mixtapeItemIds
  runtime.songDragCartOnly = false
  runtime.songDragOriginDeck = originDeck

  event.dataTransfer.effectAllowed = isNeteaseStoreCopyOnlySource(listUuid) ? 'copy' : 'copyMove'
  event.dataTransfer.setData(
    'application/x-song-drag',
    JSON.stringify({
      type: 'song',
      ...(isDjSource ? {} : { paths: [song.filePath] }),
      sourceLibraryName,
      sourceSongListUUID: listUuid,
      ...(mixtapeItemIds.length ? { sourceMixtapeItemIds: mixtapeItemIds } : {})
    })
  )

  // 非 DJ 来源同步注册跨窗口 Mixtape 拖拽会话，让独立 Mixtape 窗口也能接收。
  if (!isDjSource) {
    const originPathSnapshot = listUuid ? libraryUtils.buildDisplayPathByUuid(listUuid) : ''
    const sessionItem = buildMixtapeDragSessionItem({
      song,
      filePath: song.filePath,
      originPathSnapshot,
      sourceSongListUUID: listUuid,
      sourceItemId: mixtapeItemIds[0]
    })
    if (sessionItem) {
      const token = createMixtapeDragSessionToken()
      const payload: MixtapeDragSessionPayload = {
        token,
        sourceSongListUUID: listUuid,
        items: [sessionItem]
      }
      const preview: MixtapeDragSessionPreview = {
        token,
        sourceSongListUUID: listUuid,
        itemCount: 1
      }
      activeMixtapeSessionToken = token
      window.electron.ipcRenderer.send('mixtape-drag-session:create', payload)
      try {
        event.dataTransfer.setData(MIXTAPE_DRAG_SESSION_MIME, JSON.stringify(preview))
        event.dataTransfer.setData('text/plain', buildMixtapeDragSessionText(token))
      } catch {}
    }
  }

  startTrackFloatingGhost(event, {
    title: String(song.title || '').trim() || extractFileBaseName(song.filePath),
    artist: String(song.artist || '').trim(),
    techText: [song.bpm ? Math.round(song.bpm) : '', song.key || ''].filter(Boolean).join(' · '),
    count: 1,
    sourceElement
  })
  if (event.isTrusted) hideNativeDragImage(event)
  return true
}

export const endPlayerSongDrag = () => {
  detachPlayerDragWindowListeners()
  activeOriginDeck = ''
  const runtime = useRuntimeStore()
  icloudSongDragging.value = false
  qqDeckDrag.value = null
  qqDropTarget.value = ''
  runtime.songDragSuppressClickUntilMs = Date.now() + 450
  cancelMixtapeSession(2000)
  clearFloatingGhost(true)
  const token = dragSessionToken
  if (cleanupTimer) clearTimeout(cleanupTimer)
  cleanupTimer = setTimeout(() => {
    cleanupTimer = null
    if (dragSessionToken !== token) return
    clearPlayerRuntimeDragState(runtime)
  }, 800)
}

export const endPlayerSongDragForOrigin = (originDeck: PlayerDragOriginDeck) => {
  if (activeOriginDeck !== originDeck) return
  endPlayerSongDrag()
}
