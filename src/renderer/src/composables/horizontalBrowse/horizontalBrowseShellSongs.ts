import { matchesUsbEditScope, type PioneerUsbEditScope } from '@shared/pioneerUsbEditing'
import { applySongStructureUpdate, type SongStructureUpdate } from '@shared/songStructureUpdate'
import type { ISongHotCue, ISongInfo, ISongMemoryCue } from 'src/types/globals'
import { areSongHotCuesEqual, normalizeSongHotCues } from '@shared/hotCues'
import { areSongMemoryCuesEqual, normalizeSongMemoryCues } from '@shared/memoryCues'
import { normalizeSongStructureAnalysis, type SongStructureAnalysis } from '@shared/songStructure'
import { normalizeSongBeatGridMapV2 } from '@shared/songBeatGridMapV2'
import { rendererFilePathKey } from '@renderer/utils/filePathComparison'

type SharedSongGridPayload = {
  usbScope?: PioneerUsbEditScope
  filePath?: string
  timeBasisOffsetMs?: number
  beatGridMap?: ISongInfo['beatGridMap'] | null
  rekordboxGridEntries?: ISongInfo['rekordboxGridEntries']
  hotCues?: ISongHotCue[]
  memoryCues?: ISongMemoryCue[]
  bpm?: number
  fileMissing?: boolean
  songStructure?: SongStructureAnalysis
  externalBeatGridPreference?: 'frkb-manual'
} | null

export const isSameHorizontalBrowseSongFilePath = (left: unknown, right: unknown) => {
  const normalize = (value: unknown) => rendererFilePathKey(typeof value === 'string' ? value : '')
  const leftPath = normalize(left)
  const rightPath = normalize(right)
  return !!leftPath && leftPath === rightPath
}

export const buildHorizontalBrowseSongSnapshot = (filePath: string): ISongInfo => {
  const normalizedPath = String(filePath || '').trim()
  const fileName = normalizedPath.split(/[/\\]/).pop() || ''
  const parts = fileName.split('.')
  const extension = parts.length > 1 ? parts.pop() || '' : ''

  return {
    filePath: normalizedPath,
    fileName,
    fileFormat: extension.toUpperCase(),
    cover: null,
    title: fileName,
    artist: '',
    album: '',
    duration: '',
    genre: '',
    label: '',
    bitrate: undefined,
    container: undefined
  }
}

export const mergeHorizontalBrowseSongWithSharedGrid = (
  song: ISongInfo,
  payload: SharedSongGridPayload
): ISongInfo => {
  if (!payload || !matchesUsbEditScope(song, payload.usbScope)) return song
  const filePath = String(payload.filePath || '').trim()
  if (!filePath || !isSameHorizontalBrowseSongFilePath(filePath, song.filePath)) return song

  let touched = false
  const nextSong: ISongInfo = { ...song }
  const currentGrid = normalizeSongBeatGridMapV2(song.beatGridMap, { allowSingleClip: true })
  const incomingGrid = normalizeSongBeatGridMapV2(payload.beatGridMap, { allowSingleClip: true })
  const preserveNativeGrid =
    !payload.usbScope &&
    (currentGrid?.source === 'rekordbox' ||
      currentGrid?.source === 'serato' ||
      currentGrid?.source === 'traktor' ||
      currentGrid?.source === 'engineDj') &&
    incomingGrid?.source !== 'manual' &&
    payload.externalBeatGridPreference !== 'frkb-manual'
  if (
    !preserveNativeGrid &&
    typeof payload.timeBasisOffsetMs === 'number' &&
    Number.isFinite(payload.timeBasisOffsetMs) &&
    nextSong.timeBasisOffsetMs !== payload.timeBasisOffsetMs
  ) {
    nextSong.timeBasisOffsetMs = payload.timeBasisOffsetMs
    touched = true
  }
  if (!preserveNativeGrid && payload.beatGridMap !== undefined) {
    const beatGridMap = normalizeSongBeatGridMapV2(payload.beatGridMap, {
      allowSingleClip: true
    })
    if (beatGridMap) {
      if (
        JSON.stringify(
          normalizeSongBeatGridMapV2(nextSong.beatGridMap, { allowSingleClip: true })
        ) !== JSON.stringify(beatGridMap)
      ) {
        nextSong.beatGridMap = beatGridMap
        touched = true
      }
      if (beatGridMap.source !== 'rekordbox' && nextSong.rekordboxGridEntries !== undefined) {
        delete nextSong.rekordboxGridEntries
        touched = true
      }
    } else {
      if (nextSong.beatGridMap !== undefined) {
        delete nextSong.beatGridMap
        touched = true
      }
      if (nextSong.rekordboxGridEntries !== undefined) {
        delete nextSong.rekordboxGridEntries
        touched = true
      }
    }
  }
  if (!preserveNativeGrid && Array.isArray(payload.rekordboxGridEntries)) {
    nextSong.rekordboxGridEntries = payload.rekordboxGridEntries.map((entry) => ({ ...entry }))
    touched = true
  }
  if (!song.setItemId && Array.isArray(payload.hotCues)) {
    const normalizedHotCues = normalizeSongHotCues(payload.hotCues)
    if (!areSongHotCuesEqual(nextSong.hotCues, normalizedHotCues)) {
      nextSong.hotCues = normalizedHotCues
      touched = true
    }
  }
  if (!song.setItemId && Array.isArray(payload.memoryCues)) {
    const normalizedMemoryCues = normalizeSongMemoryCues(payload.memoryCues)
    if (!areSongMemoryCuesEqual(nextSong.memoryCues, normalizedMemoryCues)) {
      nextSong.memoryCues = normalizedMemoryCues
      touched = true
    }
  }
  if (
    !preserveNativeGrid &&
    typeof payload.bpm === 'number' &&
    Number.isFinite(payload.bpm) &&
    nextSong.bpm !== payload.bpm
  ) {
    nextSong.bpm = payload.bpm
    touched = true
  }
  if (payload.fileMissing === true && nextSong.fileMissing !== true) {
    nextSong.fileMissing = true
    touched = true
  }
  const songStructure = normalizeSongStructureAnalysis(payload.songStructure)
  if (songStructure) {
    nextSong.songStructure = songStructure
    touched = true
  }
  return touched ? nextSong : song
}

export const mergeHorizontalBrowseSongWithStructure = (
  song: ISongInfo,
  payload: SongStructureUpdate | null
): ISongInfo => {
  if (!payload) return song
  const filePath = String(payload.filePath || '').trim()
  if (!filePath || !isSameHorizontalBrowseSongFilePath(filePath, song.filePath)) return song
  return applySongStructureUpdate(song, payload)
}

export const mergeHorizontalBrowseSongWithHotCues = (
  song: ISongInfo,
  payload: {
    usbScope?: PioneerUsbEditScope
    filePath?: string
    setItemId?: string
    hotCues?: ISongHotCue[]
  } | null
): ISongInfo => {
  if (!payload || !matchesUsbEditScope(song, payload.usbScope)) return song
  const filePath = String(payload.filePath || '').trim()
  if (!filePath || !isSameHorizontalBrowseSongFilePath(filePath, song.filePath)) return song
  if (song.setItemId !== payload.setItemId) return song
  const normalizedHotCues = normalizeSongHotCues(payload.hotCues)
  if (areSongHotCuesEqual(song.hotCues, normalizedHotCues)) return song
  return {
    ...song,
    hotCues: normalizedHotCues
  }
}

export const mergeHorizontalBrowseSongWithMemoryCues = (
  song: ISongInfo,
  payload: {
    usbScope?: PioneerUsbEditScope
    filePath?: string
    setItemId?: string
    memoryCues?: ISongMemoryCue[]
  } | null
): ISongInfo => {
  if (!payload || !matchesUsbEditScope(song, payload.usbScope)) return song
  const filePath = String(payload.filePath || '').trim()
  if (!filePath || !isSameHorizontalBrowseSongFilePath(filePath, song.filePath)) return song
  if (song.setItemId !== payload.setItemId) return song
  const normalizedMemoryCues = normalizeSongMemoryCues(payload.memoryCues)
  if (areSongMemoryCuesEqual(song.memoryCues, normalizedMemoryCues)) return song
  return {
    ...song,
    memoryCues: normalizedMemoryCues
  }
}
