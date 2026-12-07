export const metadataTextFields = [
  'title',
  'artist',
  'album',
  'albumArtist',
  'year',
  'genre',
  'composer',
  'lyricist',
  'label',
  'catalogNumber',
  'isrc',
  'comment',
  'lyrics'
] as const

export const metadataNumberFields = ['trackNo', 'trackTotal', 'discNo', 'discTotal'] as const

export type TrackMetadataRevision = {
  size: number
  mtimeMs: number
  ctimeMs: number
  dev: number
  ino: number
}
