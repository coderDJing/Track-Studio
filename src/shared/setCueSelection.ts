import { normalizeSongHotCues } from './hotCues'
import { normalizeSongMemoryCues } from './memoryCues'
import { isNeteasePendingPath, isNeteasePreviewUrl } from './netease'
import { isQqVirtualTrackPath } from './qqMusic'
import type { ISongInfo } from '../types/globals'

type CueOverview = Pick<
  ISongInfo,
  | 'filePath'
  | 'duration'
  | 'hotCues'
  | 'memoryCues'
  | 'waveformPreviewListRoot'
  | 'externalLibraryKind'
  | 'externalSourceKind'
  | 'externalAnalyzePath'
  | 'externalWaveformRootPath'
  | 'pioneerAnalyzePath'
  | 'pioneerDeviceRootPath'
>
export type SetCueSource = Partial<
  CueOverview &
    Pick<ISongInfo, 'title' | 'artist' | 'fileName' | 'neteaseLocalPath' | 'fileMissing'>
>
export type SetCueRow = {
  index: number
  title: string
  artist?: string
  hot: number
  memory: number
  loops: number
  preview: CueOverview
}

export function markedSetRows(songs: readonly SetCueSource[]): SetCueRow[] {
  const rows: SetCueRow[] = []
  songs.forEach((song, index) => {
    const hot = normalizeSongHotCues(song.hotCues)
    const memory = normalizeSongMemoryCues(song.memoryCues)
    if (!hot.length && !memory.length) return
    const path = song.neteaseLocalPath || song.filePath
    const unavailable =
      song.fileMissing ||
      isNeteasePreviewUrl(path) ||
      isNeteasePendingPath(path) ||
      isQqVirtualTrackPath(path)
    rows.push({
      index,
      title: song.title || song.fileName || '',
      artist: song.artist,
      hot: hot.length,
      memory: memory.length,
      loops: [...hot, ...memory].filter((cue) => cue.isLoop).length,
      // Carry the selected row's markers, never cover art or decoded waveform data.
      preview: {
        filePath: unavailable ? '' : path || '',
        duration: song.duration || '',
        hotCues: hot,
        memoryCues: memory,
        waveformPreviewListRoot: song.waveformPreviewListRoot,
        externalLibraryKind: song.externalLibraryKind,
        externalSourceKind: song.externalSourceKind,
        externalAnalyzePath: song.externalAnalyzePath,
        externalWaveformRootPath: song.externalWaveformRootPath,
        pioneerAnalyzePath: song.pioneerAnalyzePath,
        pioneerDeviceRootPath: song.pioneerDeviceRootPath
      }
    })
  })
  return rows
}

export function applySetCueChoice<T extends SetCueSource>(
  songs: readonly T[],
  inherit: ReadonlySet<number>
): T[] {
  return songs.map((song, index) => ({
    ...song,
    hotCues: inherit.has(index) ? song.hotCues?.map((cue) => ({ ...cue })) : [],
    memoryCues: inherit.has(index) ? song.memoryCues?.map((cue) => ({ ...cue })) : []
  }))
}

export type SetCuePreview = {
  status: 'choose-cues'
  rows: SetCueRow[]
  total: number
  revision: string
}
export type SetCueAnswer = { revision: string; inherit: number[] }
