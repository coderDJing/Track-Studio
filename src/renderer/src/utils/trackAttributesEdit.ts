import confirm from '@renderer/components/confirmDialog'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import { rendererFilePathKey, sameRendererFilePath } from '@renderer/utils/filePathComparison'
import emitter from '@renderer/utils/mitt'
import { retainQueueOrigin } from '@renderer/utils/playbackQueueSnapshot'
import { requestPioneerUsbSongEdit } from '@renderer/utils/pioneerUsbEditing'
import {
  prepareAndApplyPioneerUsbWrite,
  showPioneerUsbWriteError
} from '@renderer/utils/pioneerUsbWrite'
import { t } from '@renderer/utils/translate'
import type { PioneerUsbEditScope } from '@shared/pioneerUsbEditing'
import type { PioneerUsbTrackAttributeUpdate } from '@shared/pioneerUsbWrite'
import { isQqPendingPath } from '@shared/qqMusic'
import {
  TRACK_COLOR_DEFINITIONS,
  getTrackColorDefinition,
  isValidTrackColorId,
  isValidTrackRating,
  normalizeCustomTrackColorName,
  normalizeTrackColorId,
  normalizeTrackRating,
  type TrackColorId,
  type TrackRating
} from '@shared/trackAttributes'
import type { IMenu, IPioneerPlaylistTrack, ISongInfo } from 'src/types/globals'

export const TRACK_ATTRIBUTES_UPDATED_EVENT = 'trackAttributes/updated'

export type TrackAttributesPatch = {
  rating?: TrackRating
  colorId?: TrackColorId
}

export type TrackAttributeUpdateBroadcastItem = {
  filePath: string
  rating?: number
  colorId?: number
  colorName?: string
  usbScope?: PioneerUsbEditScope
}

export type TrackAttributesUpdatedBroadcastPayload = {
  updates?: TrackAttributeUpdateBroadcastItem[]
}

export const isEditablePioneerRekordboxUsbSong = (
  song: ISongInfo | null | undefined
): song is ISongInfo & {
  pioneerUsbSource: {
    rootPath: string
    libraryType: 'deviceLibrary' | 'oneLibrary'
    usbUuid?: string
    trackId: number
  }
} =>
  Boolean(
    song &&
    !song.fileMissing &&
    song.externalSourceKind === 'usb' &&
    song.pioneerUsbSource?.rootPath &&
    (song.pioneerUsbSource.libraryType === 'deviceLibrary' ||
      song.pioneerUsbSource.libraryType === 'oneLibrary') &&
    Number.isSafeInteger(song.pioneerUsbSource.trackId) &&
    song.pioneerUsbSource.trackId > 0
  )

export const isEditableLocalLibrarySong = (
  song: ISongInfo | null | undefined
): song is ISongInfo => {
  if (!song || !song.filePath || song.fileMissing) return false
  if (song.externalSourceKind || song.externalLibraryKind) return false
  if (song.icloudOrigin) return false
  if (song.recycleBinSourceType || typeof song.deletedAtMs === 'number') return false
  if (song.neteaseSongId || song.neteasePendingDownload) return false
  if (isQqPendingPath(song.filePath)) return false
  if (song.qqMusicOrigin && !song.setItemId && !song.mixtapeItemId) return false
  const trimmed = song.filePath.trim()
  if (!trimmed) return false
  if (/^[a-z][a-z0-9+.-]+:\/\//i.test(trimmed)) return false
  if (/^(?:netease|qqmusic|icloud):/i.test(trimmed)) return false
  return true
}

export const canEditSongTrackAttributes = (song: ISongInfo | null | undefined): boolean =>
  isEditablePioneerRekordboxUsbSong(song) || isEditableLocalLibrarySong(song)

export const getTrackColorStandardLabel = (colorId: unknown): string => {
  const def = getTrackColorDefinition(colorId)
  if (!def) return t('trackAttributes.colors.none')
  return t(def.i18nKey)
}

export const getTrackColorDisplayLabel = (colorId: unknown, customName?: unknown): string => {
  const def = getTrackColorDefinition(colorId)
  if (!def) return ''
  const custom = normalizeCustomTrackColorName(def.id, customName)
  return custom || t(def.i18nKey)
}

export const getTrackColorTooltipLabel = (colorId: unknown, customName?: unknown): string => {
  const def = getTrackColorDefinition(colorId)
  if (!def) return t('trackAttributes.colors.none')
  const standard = t(def.i18nKey)
  const custom = normalizeCustomTrackColorName(def.id, customName)
  if (!custom || custom === standard) return standard
  return `${custom} (${standard})`
}

export const matchesSongTrackAttributeUpdate = (
  song: ISongInfo | null | undefined,
  update: TrackAttributeUpdateBroadcastItem
): boolean => {
  if (!song?.filePath || !update?.filePath) return false
  if (!sameRendererFilePath(song.filePath, update.filePath)) return false
  if (update.usbScope?.source) {
    if (!song.pioneerUsbSource) return false
    return (
      sameRendererFilePath(song.pioneerUsbSource.rootPath, update.usbScope.source.rootPath) &&
      song.pioneerUsbSource.trackId === update.usbScope.source.trackId
    )
  }
  return !song.externalSourceKind && !song.externalLibraryKind
}

export const patchSongWithTrackAttributeUpdate = (
  song: ISongInfo,
  update: TrackAttributeUpdateBroadcastItem
): ISongInfo => {
  if (!matchesSongTrackAttributeUpdate(song, update)) return song
  const hasRating = isValidTrackRating(update.rating)
  const hasColor = isValidTrackColorId(update.colorId)
  if (!hasRating && !hasColor) return song

  const prevRating = normalizeTrackRating(song.rating)
  const nextRating = hasRating ? normalizeTrackRating(update.rating) : prevRating
  const prevColorId = normalizeTrackColorId(song.colorId)
  const nextColorId = hasColor ? normalizeTrackColorId(update.colorId) : prevColorId
  const nextColorName =
    nextColorId === 0
      ? undefined
      : typeof update.colorName === 'string'
        ? normalizeCustomTrackColorName(nextColorId, update.colorName)
        : prevColorId === nextColorId
          ? normalizeCustomTrackColorName(nextColorId, song.colorName)
          : undefined

  if (
    prevRating === nextRating &&
    prevColorId === nextColorId &&
    (song.colorName || undefined) === nextColorName
  ) {
    return song
  }

  const patched: ISongInfo = { ...song }
  if (nextRating > 0) {
    patched.rating = nextRating
  } else {
    delete patched.rating
  }
  if (nextColorId > 0) {
    patched.colorId = nextColorId
    if (nextColorName) {
      patched.colorName = nextColorName
    } else {
      delete patched.colorName
    }
  } else {
    delete patched.colorId
    delete patched.colorName
  }
  return patched
}

export const patchPioneerTrackWithAttributeUpdate = (
  track: IPioneerPlaylistTrack,
  sourceRootPath: string,
  update: TrackAttributeUpdateBroadcastItem
): IPioneerPlaylistTrack => {
  if (!update.usbScope?.source) return track
  if (!sameRendererFilePath(sourceRootPath, update.usbScope.source.rootPath)) return track
  if (track.trackId !== update.usbScope.source.trackId) return track

  const hasRating = isValidTrackRating(update.rating)
  const hasColor = isValidTrackColorId(update.colorId)
  if (!hasRating && !hasColor) return track

  const prevRating = normalizeTrackRating(track.rating)
  const nextRating = hasRating ? normalizeTrackRating(update.rating) : prevRating
  const prevColorId = normalizeTrackColorId(track.colorId)
  const nextColorId = hasColor ? normalizeTrackColorId(update.colorId) : prevColorId
  const nextColorName =
    nextColorId === 0
      ? undefined
      : typeof update.colorName === 'string'
        ? normalizeCustomTrackColorName(nextColorId, update.colorName)
        : prevColorId === nextColorId
          ? normalizeCustomTrackColorName(nextColorId, track.colorName)
          : undefined

  if (
    prevRating === nextRating &&
    prevColorId === nextColorId &&
    (track.colorName || undefined) === nextColorName
  ) {
    return track
  }

  const patched: IPioneerPlaylistTrack = { ...track }
  if (nextRating > 0) {
    patched.rating = nextRating
  } else {
    delete patched.rating
  }
  if (nextColorId > 0) {
    patched.colorId = nextColorId
    if (nextColorName) {
      patched.colorName = nextColorName
    } else {
      delete patched.colorName
    }
  } else {
    delete patched.colorId
    delete patched.colorName
  }
  return patched
}

export const patchRuntimePlaybackTrackAttributes = (
  runtime: ReturnType<typeof useRuntimeStore>,
  updates: readonly TrackAttributeUpdateBroadcastItem[]
) => {
  if (!updates.length) return
  const byPath = new Map<string, TrackAttributeUpdateBroadcastItem[]>()
  for (const update of updates) {
    const key = rendererFilePathKey(update.filePath)
    const group = byPath.get(key)
    if (group) group.push(update)
    else byPath.set(key, [update])
  }
  const patchOne = (song: ISongInfo) => {
    const group = byPath.get(rendererFilePathKey(song.filePath))
    return group ? group.reduce<ISongInfo>(patchSongWithTrackAttributeUpdate, song) : song
  }
  const patchQueue = (queue: ISongInfo[]) => {
    let next = queue
    queue.forEach((song, index) => {
      const updated = patchOne(song)
      if (updated === song) return
      if (next === queue) next = [...queue]
      next[index] = updated
    })
    return next === queue ? queue : retainQueueOrigin(queue, next)
  }
  const { playingData, horizontalBrowseDecks: decks } = runtime
  if (playingData.playingSong) {
    const updated = patchOne(playingData.playingSong)
    if (updated !== playingData.playingSong) playingData.playingSong = updated
  }
  const queue = patchQueue(playingData.playingSongListData)
  if (queue !== playingData.playingSongListData) playingData.playingSongListData = queue
  for (const deck of ['top', 'bottom'] as const) {
    const song = decks[`${deck}Song`]
    if (song) {
      const updated = patchOne(song)
      if (updated !== song) decks[`${deck}Song`] = updated
    }
    const source = decks[`${deck}SongListData`]
    const next = patchQueue(source)
    if (next !== source) decks[`${deck}SongListData`] = next
  }
}

export const subscribeTrackAttributesUpdated = (
  listener: (updates: TrackAttributeUpdateBroadcastItem[]) => void
): (() => void) => {
  const handlePayload = (payload: unknown) => {
    if (!payload || typeof payload !== 'object' || !('updates' in payload)) return
    const raw = (payload as TrackAttributesUpdatedBroadcastPayload).updates
    if (!Array.isArray(raw) || raw.length === 0) return
    listener(raw)
  }
  const onIpc = (_event: unknown, payload: unknown) => handlePayload(payload)
  window.electron?.ipcRenderer?.on('song-track-attributes-updated', onIpc)
  emitter.on(TRACK_ATTRIBUTES_UPDATED_EVENT, handlePayload)
  return () => {
    window.electron?.ipcRenderer?.removeListener('song-track-attributes-updated', onIpc)
    emitter.off(TRACK_ATTRIBUTES_UPDATED_EVENT, handlePayload)
  }
}

export const applyTrackAttributesEdit = async (
  songs: readonly (ISongInfo | null | undefined)[],
  patch: TrackAttributesPatch
): Promise<boolean> => {
  const hasRating = patch.rating !== undefined
  const hasColor = patch.colorId !== undefined
  if (!hasRating && !hasColor) return false

  const editable = songs.filter((song): song is ISongInfo => canEditSongTrackAttributes(song))
  if (!editable.length) return false

  const usbSongs = editable.filter(isEditablePioneerRekordboxUsbSong)
  const localSongs = editable.filter(isEditableLocalLibrarySong)

  let anySucceeded = false

  if (usbSongs.length === 1) {
    const target = usbSongs[0]
    try {
      const result = await requestPioneerUsbSongEdit(
        target,
        {
          kind: 'set-track-attributes',
          ...(hasRating ? { rating: patch.rating } : {}),
          ...(hasColor ? { colorId: patch.colorId } : {})
        },
        { emitChanged: false }
      )
      if (result) {
        anySucceeded = true
        emitter.emit('pioneerUsb/changed', {
          rootPath: target.pioneerUsbSource.rootPath,
          analysisUnchanged: true
        })
      }
    } catch (error) {
      await showPioneerUsbWriteError(error)
    }
  } else if (usbSongs.length > 1) {
    type UsbBatchGroup = {
      rootPath: string
      libraryType: 'deviceLibrary' | 'oneLibrary'
      usbUuid?: string
      songsByTrackId: Map<number, (typeof usbSongs)[number]>
    }
    const groups = new Map<string, UsbBatchGroup>()
    for (const song of usbSongs) {
      const src = song.pioneerUsbSource
      const groupKey = `${rendererFilePathKey(src.rootPath)}::${src.libraryType}::${src.usbUuid || ''}`
      let group = groups.get(groupKey)
      if (!group) {
        group = {
          rootPath: src.rootPath,
          libraryType: src.libraryType,
          usbUuid: src.usbUuid,
          songsByTrackId: new Map()
        }
        groups.set(groupKey, group)
      }
      group.songsByTrackId.set(src.trackId, song)
    }
    const label = hasRating ? t('trackAttributes.setRating') : t('trackAttributes.setColor')
    for (const group of groups.values()) {
      const updates: PioneerUsbTrackAttributeUpdate[] = [...group.songsByTrackId.keys()].map(
        (trackId) => ({
          trackId,
          ...(hasRating ? { rating: patch.rating } : {}),
          ...(hasColor ? { colorId: patch.colorId } : {})
        })
      )
      const summary = await prepareAndApplyPioneerUsbWrite(
        {
          rootPath: group.rootPath,
          usbUuid: group.usbUuid,
          libraryType: group.libraryType,
          operation: {
            kind: 'set-track-attributes',
            updates
          }
        },
        label
      )
      if (summary) {
        anySucceeded = true
        const broadcastItems: TrackAttributeUpdateBroadcastItem[] = [
          ...group.songsByTrackId.values()
        ].map((song) => ({
          filePath: song.filePath,
          ...(hasRating ? { rating: patch.rating } : {}),
          ...(hasColor ? { colorId: patch.colorId } : {}),
          usbScope: {
            source: { ...song.pioneerUsbSource },
            libraries: summary.libraries
          }
        }))
        emitter.emit(TRACK_ATTRIBUTES_UPDATED_EVENT, { updates: broadcastItems })
        emitter.emit('pioneerUsb/changed', {
          rootPath: group.rootPath,
          analysisUnchanged: true
        })
      }
    }
  }

  if (localSongs.length > 0) {
    const byPath = new Map<string, string>()
    for (const song of localSongs) {
      const key = rendererFilePathKey(song.filePath)
      if (!byPath.has(key)) {
        byPath.set(key, song.filePath)
      }
    }
    const entries = [...byPath.values()].map((filePath) => ({
      filePath,
      ...(hasRating ? { rating: patch.rating } : {}),
      ...(hasColor ? { colorId: patch.colorId } : {})
    }))
    try {
      await window.electron.ipcRenderer.invoke('song:set-track-attributes', { entries })
      anySucceeded = true
    } catch (error) {
      await confirm({
        title: t('common.error'),
        content: [error instanceof Error ? error.message : String(error)],
        confirmShow: false
      })
    }
  }

  return anySucceeded
}

export const createTrackAttributesContextMenuGroup = (): IMenu[] => [
  {
    menuName: 'trackAttributes.setRating',
    children: [
      { menuName: 'trackAttributes.setRating.5', labelKey: 'trackAttributes.ratingMenu.5' },
      { menuName: 'trackAttributes.setRating.4', labelKey: 'trackAttributes.ratingMenu.4' },
      { menuName: 'trackAttributes.setRating.3', labelKey: 'trackAttributes.ratingMenu.3' },
      { menuName: 'trackAttributes.setRating.2', labelKey: 'trackAttributes.ratingMenu.2' },
      { menuName: 'trackAttributes.setRating.1', labelKey: 'trackAttributes.ratingMenu.1' },
      { menuName: 'trackAttributes.clearRating' }
    ]
  },
  {
    menuName: 'trackAttributes.setColor',
    children: [
      ...TRACK_COLOR_DEFINITIONS.map((def): IMenu => ({
        menuName: `trackAttributes.setColor.${def.id}`,
        labelKey: def.i18nKey
      })),
      { menuName: 'trackAttributes.clearColor' }
    ]
  }
]

export const resolveTrackAttributeContextMenuPatch = (
  menuName: string
): TrackAttributesPatch | null => {
  if (menuName === 'trackAttributes.clearRating') {
    return { rating: 0 }
  }
  if (menuName.startsWith('trackAttributes.setRating.')) {
    const stars = Number(menuName.slice('trackAttributes.setRating.'.length))
    if (isValidTrackRating(stars) && stars > 0) {
      return { rating: stars }
    }
  }
  if (menuName === 'trackAttributes.clearColor') {
    return { colorId: 0 }
  }
  if (menuName.startsWith('trackAttributes.setColor.')) {
    const colorId = Number(menuName.slice('trackAttributes.setColor.'.length))
    if (isValidTrackColorId(colorId) && colorId > 0) {
      return { colorId }
    }
  }
  return null
}
