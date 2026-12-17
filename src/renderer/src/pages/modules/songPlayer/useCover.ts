import { createIcloudCovers } from '@renderer/utils/icloudCovers'
import { qqCoverPath } from '@shared/qqMusic'
import { isIcloudPlaybackUrl, type IcloudPicture } from '@shared/icloudLibrary'
import { icloudInvoke } from '@renderer/utils/icloudLibrary'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import { ref, onUnmounted } from 'vue'
import rightClickMenu from '@renderer/components/rightClickMenu'
import { t } from '@renderer/utils/translate'
import { useRuntimeStore } from '@renderer/stores/runtime'
import emitter from '@renderer/utils/mitt'
import libraryUtils from '@renderer/utils/libraryUtils'
import { resolvePlaybackEffectiveSourceUuid } from './playbackSavedFilterSource'

type BufferLikeData = {
  type?: unknown
  data?: unknown
}

export type CoverSaveSnapshot = {
  blobUrl: string
  songTitle: string
  artist: string
  format: string
}

export const saveCoverBlobAs = (snapshot: CoverSaveSnapshot) => {
  let extension = 'jpg'
  if (snapshot.format) {
    if (snapshot.format.includes('png')) extension = 'png'
    else if (snapshot.format.includes('jpeg') || snapshot.format.includes('jpg')) extension = 'jpg'
  }
  const suggestedName = `${snapshot.artist} - ${snapshot.songTitle}.${extension}`
  const link = document.createElement('a')
  link.href = snapshot.blobUrl
  link.download = suggestedName
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
}

export const showSaveCoverContextMenu = async (
  event: MouseEvent,
  snapshot: CoverSaveSnapshot | null
) => {
  if (!snapshot?.blobUrl) return
  const result = await rightClickMenu({
    menuArr: [[{ menuName: 'tracks.saveCoverAs', shortcutKey: '' }]],
    clickEvent: event
  })
  if (result !== 'cancel' && result.menuName === 'tracks.saveCoverAs') {
    saveCoverBlobAs(snapshot)
  }
}

export function useCover(runtime: ReturnType<typeof useRuntimeStore>) {
  const coverBlobUrl = ref('')
  let cloudOwned = false,
    coverPath = '',
    coverRequestSeq = 0
  const cloudCovers = createIcloudCovers({
    resolve: (path) => {
      const song = runtime.playingData.playingSong,
        origin = song?.icloudOrigin
      return song?.filePath && sameRendererFilePath(song.filePath, path) && origin
        ? { relative: origin.relativePath, token: origin.rootToken }
        : null
    },
    read: (path, token, id) =>
      icloudInvoke<IcloudPicture | null>('icloud:cover', [path], token, id),
    cancel: (id) => {
      void icloudInvoke('icloud:cancel', id).catch(() => {})
    }
  })

  const songInfoShow = ref(false)
  const isShowingContextMenu = ref(false)
  const contextMenuCoverSnapshot = ref<CoverSaveSnapshot | null>(null)
  let songInfoHideTimer: ReturnType<typeof setTimeout> | null = null
  let isCoverHovered = false
  let isSongInfoHovered = false

  const clearSongInfoHideTimer = () => {
    if (!songInfoHideTimer) return
    clearTimeout(songInfoHideTimer)
    songInfoHideTimer = null
  }

  const scheduleSongInfoHide = () => {
    clearSongInfoHideTimer()
    songInfoHideTimer = setTimeout(() => {
      songInfoHideTimer = null
      const colorPopoverOpen =
        typeof document !== 'undefined' &&
        Boolean(document.querySelector('[data-track-color-popover="true"]'))
      if (isCoverHovered || isSongInfoHovered || isShowingContextMenu.value || colorPopoverOpen) {
        return
      }
      songInfoShow.value = false
    }, 200)
  }

  const disposeCoverUrl = () => {
    if (!cloudOwned && coverBlobUrl.value && coverBlobUrl.value.startsWith('blob:')) {
      URL.revokeObjectURL(coverBlobUrl.value)
    }
    cloudCovers.clear()
    cloudOwned = false
    coverBlobUrl.value = ''
  }

  const toUint8Array = (raw: unknown): Uint8Array | null => {
    if (!raw) return null
    if (raw instanceof Uint8Array) return raw
    if (Array.isArray(raw)) return new Uint8Array(raw as number[])
    if (raw && typeof raw === 'object') {
      const data = raw as BufferLikeData
      if (Array.isArray(data.data)) {
        return new Uint8Array(data.data)
      }
    }
    return null
  }

  const applyCoverBytes = (bytes: Uint8Array, format?: string) => {
    disposeCoverUrl()
    const cloned = bytes.slice()
    const blob = new Blob([cloned], {
      type: format || 'image/jpeg'
    })
    coverBlobUrl.value = URL.createObjectURL(blob)
  }

  const setCoverByIPC = async (filePath: string) => {
    const requestSeq = ++coverRequestSeq
    if (!sameRendererFilePath(coverPath, filePath)) {
      disposeCoverUrl()
      coverPath = filePath
    }
    if (isIcloudPlaybackUrl(filePath)) {
      const song = runtime.playingData.playingSong
      if (!song || !sameRendererFilePath(song.filePath, filePath) || !song.icloudOrigin) return
      cloudCovers.setVisibleSongs([song])
      const url = await cloudCovers.fetchCoverUrl(filePath)
      if (
        requestSeq === coverRequestSeq &&
        sameRendererFilePath(coverPath, filePath) &&
        sameRendererFilePath(runtime.playingData.playingSong?.filePath, filePath)
      ) {
        cloudOwned = true
        coverBlobUrl.value = url || ''
      }
      return
    }

    const preferLargerThumb = await fetchCoverFromCache(filePath, 512, requestSeq)
    if (preferLargerThumb || requestSeq !== coverRequestSeq) return

    const fallbackThumb = await fetchCoverFromCache(filePath, 256, requestSeq)
    if (fallbackThumb || requestSeq !== coverRequestSeq) return

    const stillCurrent = sameRendererFilePath(filePath, runtime.playingData.playingSong?.filePath)
    if (stillCurrent && requestSeq === coverRequestSeq) {
      disposeCoverUrl()
    }
  }

  const fetchCoverFromCache = async (
    filePath: string,
    size: number = 256,
    requestSeq = coverRequestSeq
  ): Promise<boolean> => {
    try {
      const songListUUID = resolvePlaybackEffectiveSourceUuid(
        runtime.playingData.playingSongListUUID,
        runtime.playingData.playingSong
      )
      const rootDir = songListUUID ? libraryUtils.findDirPathByUuid(songListUUID) : undefined
      const thumb = await window.electron.ipcRenderer.invoke(
        'getSongCoverThumb',
        qqCoverPath(runtime.playingData.playingSong?.qqMusicOrigin) || filePath,
        size,
        rootDir || ''
      )
      if (
        requestSeq !== coverRequestSeq ||
        !thumb ||
        !sameRendererFilePath(filePath, runtime.playingData.playingSong?.filePath)
      ) {
        return false
      }
      if (thumb.data) {
        const bytes = toUint8Array(thumb.data)
        if (bytes && bytes.length > 0) {
          applyCoverBytes(bytes, thumb.format)
          return true
        }
      }
      if (thumb.dataUrl && typeof thumb.dataUrl === 'string') {
        disposeCoverUrl()
        coverBlobUrl.value = thumb.dataUrl
        return true
      }
      if (requestSeq === coverRequestSeq) disposeCoverUrl()
      return false
    } catch (cacheError) {
      if (
        requestSeq === coverRequestSeq &&
        sameRendererFilePath(runtime.playingData.playingSong?.filePath, filePath)
      ) {
        disposeCoverUrl()
      }
      return false
    }
  }

  const handleSongMetadataUpdated = (payload: { filePath?: string }) => {
    const filePath = payload?.filePath
    if (!filePath) return
    if (sameRendererFilePath(runtime.playingData.playingSong?.filePath, filePath)) {
      setCoverByIPC(filePath)
    }
  }

  const handleCoverMouseEnter = () => {
    isCoverHovered = true
    clearSongInfoHideTimer()
    songInfoShow.value = true
  }

  const handleCoverMouseLeave = () => {
    isCoverHovered = false
    scheduleSongInfoHide()
  }

  const handleSongInfoMouseEnter = () => {
    isSongInfoHovered = true
    clearSongInfoHideTimer()
  }

  const handleSongInfoMouseLeave = () => {
    isSongInfoHovered = false
    scheduleSongInfoHide()
  }

  const saveCoverAs = () => {
    if (!contextMenuCoverSnapshot.value) return
    saveCoverBlobAs(contextMenuCoverSnapshot.value)
  }

  const showCoverContextMenu = async (event: MouseEvent) => {
    if (!coverBlobUrl.value) return

    setTimeout(async () => {
      isShowingContextMenu.value = true
      clearSongInfoHideTimer()
      const currentSong = runtime.playingData.playingSong
      if (currentSong && coverBlobUrl.value) {
        contextMenuCoverSnapshot.value = {
          blobUrl: coverBlobUrl.value,
          songTitle: currentSong.title || t('tracks.unknownTrack'),
          artist: currentSong.artist || t('tracks.unknownArtist'),
          format: 'image/jpeg'
        }
      }

      await showSaveCoverContextMenu(event, contextMenuCoverSnapshot.value)
      isShowingContextMenu.value = false
      contextMenuCoverSnapshot.value = null
      scheduleSongInfoHide()
    }, 0)
  }

  onUnmounted(() => {
    coverRequestSeq += 1
    clearSongInfoHideTimer()
    disposeCoverUrl()
    emitter.off('songMetadataUpdated', handleSongMetadataUpdated)
  })

  emitter.on('songMetadataUpdated', handleSongMetadataUpdated)

  return {
    coverBlobUrl,
    songInfoShow,
    isShowingContextMenu,
    contextMenuCoverSnapshot,
    setCoverByIPC,
    handleCoverMouseEnter,
    handleCoverMouseLeave,
    handleSongInfoMouseEnter,
    handleSongInfoMouseLeave,
    showCoverContextMenu,
    saveCoverAs,
    disposeCoverUrl
  }
}
