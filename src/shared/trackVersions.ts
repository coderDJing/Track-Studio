export const TRACK_VERSION_STEM_IDS = ['vocal', 'inst', 'bass', 'drums'] as const
export type TrackVersionStemId = (typeof TRACK_VERSION_STEM_IDS)[number]
type StemTrackVersionKind = `stem-${TrackVersionStemId}`

export const TRACK_VERSION_KINDS = [
  'edit',
  'conversion',
  'bpm-fix',
  ...TRACK_VERSION_STEM_IDS.map((id): StemTrackVersionKind => `stem-${id}`)
] as const

export type TrackVersionKind = (typeof TRACK_VERSION_KINDS)[number]

export type RelatedTrackVersion = {
  id: string
  fileName: string
  filePath: string
  songListUuid: string
  playlistName: string
  libraryName: 'FilterLibrary' | 'CuratedLibrary'
  isSource: boolean
  kind: TrackVersionKind | null
}
