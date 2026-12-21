import { isSameSongBeatGridQuality, normalizeSongBeatGridQuality } from '@shared/beatGridQuality'
import { neteaseSongMatchesPath, parseNeteaseSongIdFromStorePath } from '@shared/netease'
import type { ISongInfo } from '../../../../../../types/globals'
import type { PreparedSongGridPatch } from './prepareSongGridPatch'

export type SongPatchFn = (song: ISongInfo) => ISongInfo

export type NormalizeSongPathFn = (value: string | undefined | null) => string

export const songMatchesPath = (
  song: ISongInfo | null | undefined,
  normalizedTargetPath: string,
  normalizePath: NormalizeSongPathFn
) => {
  if (!song || !normalizedTargetPath) return false
  if (normalizePath(song.filePath) === normalizedTargetPath) return true
  return neteaseSongMatchesPath(song, normalizedTargetPath, normalizePath)
}

export const attachNeteaseLocalPathIfMissing = (
  song: ISongInfo,
  eventFilePath: string,
  normalizePath: NormalizeSongPathFn
) => {
  if (song.neteaseLocalPath) return song
  const rawPath = String(eventFilePath || '').trim()
  if (!parseNeteaseSongIdFromStorePath(rawPath)) return song
  if (!neteaseSongMatchesPath(song, rawPath, normalizePath)) return song
  return { ...song, neteaseLocalPath: rawPath }
}

const findSongIndexByPath = (
  songs: readonly ISongInfo[],
  normalizedTargetPath: string,
  normalizePath: NormalizeSongPathFn
) => {
  for (let index = 0; index < songs.length; index += 1) {
    if (songMatchesPath(songs[index], normalizedTargetPath, normalizePath)) {
      return index
    }
  }
  return -1
}

const patchSongListAtIndex = (songs: ISongInfo[], index: number, patch: SongPatchFn) => {
  if (index < 0 || index >= songs.length) return false
  const currentSong = songs[index]
  if (!currentSong) return false
  const nextSong = patch(currentSong)
  if (nextSong === currentSong) return false
  songs[index] = nextSong
  return true
}

export const patchSongListByPath = (
  songs: ISongInfo[] | null | undefined,
  normalizedTargetPath: string,
  patch: SongPatchFn,
  normalizePath: NormalizeSongPathFn,
  setItemId?: string
) => {
  if (!songs?.length) return false
  const targetIndex = setItemId
    ? songs.findIndex(
        (song) =>
          song.setItemId === setItemId && songMatchesPath(song, normalizedTargetPath, normalizePath)
      )
    : findSongIndexByPath(songs, normalizedTargetPath, normalizePath)
  return patchSongListAtIndex(songs, targetIndex, patch)
}

export const applyPreparedSongGridPatch = (
  song: ISongInfo,
  patch: PreparedSongGridPatch,
  normalizePath: NormalizeSongPathFn
) => {
  let touched = false
  const nextSong: ISongInfo = { ...song }
  if (patch.nextBeatGridMap) {
    if (nextSong.beatGridMap?.signature !== patch.nextBeatGridMap.signature) {
      nextSong.beatGridMap = patch.nextBeatGridMap
      touched = true
    }
  } else if (patch.shouldClearBeatGridMap && nextSong.beatGridMap !== undefined) {
    delete nextSong.beatGridMap
    touched = true
  }
  if (patch.hasTimeBasisOffsetMs && nextSong.timeBasisOffsetMs !== patch.timeBasisOffsetMs) {
    nextSong.timeBasisOffsetMs = patch.timeBasisOffsetMs
    touched = true
  }
  if (patch.hasBeatGridQualityPayload) {
    const nextQuality = patch.nextBeatGridQuality
    const currentQuality = normalizeSongBeatGridQuality(nextSong.beatGridQuality)
    if (!isSameSongBeatGridQuality(currentQuality, nextQuality)) {
      if (nextQuality) nextSong.beatGridQuality = nextQuality
      else delete nextSong.beatGridQuality
      touched = true
    }
  }
  const resolved = touched ? nextSong : song
  return attachNeteaseLocalPathIfMissing(resolved, patch.eventFilePath, normalizePath)
}

export const findGridPatchForSong = (
  song: ISongInfo | undefined,
  patchByPath: Map<string, PreparedSongGridPatch>,
  normalizePath: NormalizeSongPathFn
) => {
  if (!song || patchByPath.size === 0) return undefined
  const direct = patchByPath.get(normalizePath(song.filePath))
  if (direct) return direct
  for (const [pathKey, patch] of patchByPath) {
    if (songMatchesPath(song, pathKey, normalizePath)) return patch
  }
  return undefined
}

export const patchSongListByGridPatchMap = (
  songs: ISongInfo[] | null | undefined,
  patchByPath: Map<string, PreparedSongGridPatch>,
  normalizePath: NormalizeSongPathFn
) => {
  if (!songs?.length || patchByPath.size === 0) return false
  let touched = false
  for (let index = 0; index < songs.length; index += 1) {
    const song = songs[index]
    const patch = findGridPatchForSong(song, patchByPath, normalizePath)
    if (!song || !patch) continue
    const nextSong = applyPreparedSongGridPatch(song, patch, normalizePath)
    if (nextSong === song) continue
    songs[index] = nextSong
    touched = true
  }
  return touched
}
