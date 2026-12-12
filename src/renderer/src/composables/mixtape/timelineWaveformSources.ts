import { RendererFilePathSet } from '@renderer/utils/filePathComparison'
import type { MixtapeTrack, MixtapeWaveformStemId } from './types'

type TrackWaveformSource = {
  filePath: string
  listRoot: string
  laneIndex: number
  laneCount: number
  skipGrid?: boolean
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
  isStemMixMode: () => boolean,
  view?: { readonly value: 1 | 2 | 4 }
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
    // Preserve the file order for the audio cache. Only the visual rows change.
    const laneCount = view?.value ?? 4
    const lanes = stemIds.map((stem) => {
      if (laneCount === 4) return ['drums', 'bass', 'inst', 'vocal'].indexOf(stem)
      return laneCount === 2 && stem !== 'vocal' ? 1 : 0
    })
    const sources = stemIds.map((stemId, index) => ({
      filePath: String(track[stemPathFields[stemId]] || '').trim(),
      listRoot,
      laneIndex: lanes[index],
      laneCount,
      skipGrid: lanes.lastIndexOf(lanes[index]) !== index,
      stemId
    }))
    return sources.every(({ filePath }) => filePath) ? sources : original()
  }

  const resolveTrackWaveformFilePaths = (track: MixtapeTrack) => [
    ...new RendererFilePathSet(resolveTrackWaveformSources(track).map(({ filePath }) => filePath))
  ]

  return { resolveWaveformListRoot, resolveTrackWaveformSources, resolveTrackWaveformFilePaths }
}
