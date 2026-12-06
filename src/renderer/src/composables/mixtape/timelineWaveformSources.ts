import { RendererFilePathSet } from '@renderer/utils/filePathComparison'
import type { MixtapeTrack, MixtapeWaveformStemId } from './types'

type TrackWaveformSource = {
  filePath: string
  listRoot: string
  laneIndex: number
  laneCount: number
  stemId: MixtapeWaveformStemId
}

export type WaveformLibrary = {
  getLibraryTreeByUUID: (uuid: string) => { type: string } | null
  findDirPathByUuid: (uuid: string) => string
}

const stemPathFields = {
  vocal: 'stemVocalPath',
  inst: 'stemInstPath',
  bass: 'stemBassPath',
  drums: 'stemDrumsPath'
} as const satisfies Record<MixtapeWaveformStemId, keyof MixtapeTrack>

export function createTimelineWaveformSources(
  library: WaveformLibrary,
  isStemMixMode: () => boolean
) {
  const resolveWaveformListRoot = (track: MixtapeTrack) => {
    const origin = track.originPlaylistUuid
    // SET and Mixtape are logical playlists. The main process resolves the physical cache root.
    if (!origin || library.getLibraryTreeByUUID(origin)?.type !== 'songList') return ''
    return library.findDirPathByUuid(origin) || ''
  }

  const resolveTrackWaveformSources = (track: MixtapeTrack): TrackWaveformSource[] => {
    if (track.fileMissing) return []
    const listRoot = resolveWaveformListRoot(track)
    const original = () => {
      const filePath = String(track.filePath || '').trim()
      return filePath
        ? [{ filePath, listRoot, laneIndex: 0, laneCount: 1, stemId: 'inst' as const }]
        : []
    }
    if (!isStemMixMode()) return original()

    const stemIds = Object.keys(stemPathFields) as MixtapeWaveformStemId[]
    const sources = stemIds.map((stemId, laneIndex) => ({
      filePath: String(track[stemPathFields[stemId]] || '').trim(),
      listRoot,
      laneIndex,
      laneCount: stemIds.length,
      stemId
    }))
    return sources.every(({ filePath }) => filePath) ? sources : original()
  }

  const resolveTrackWaveformFilePaths = (track: MixtapeTrack) => [
    ...new RendererFilePathSet(resolveTrackWaveformSources(track).map(({ filePath }) => filePath))
  ]

  return { resolveWaveformListRoot, resolveTrackWaveformSources, resolveTrackWaveformFilePaths }
}
