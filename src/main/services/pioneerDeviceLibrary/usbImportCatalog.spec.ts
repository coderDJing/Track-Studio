import { expect, it } from 'vitest'
import { createImportEditor, emptyUsbCatalog, type ImportMetadata } from './usbImportCatalog'
import { associateImport } from './usbImportOrigins'
import { synchronizedCatalogs } from './usbReconcile'

const meta: ImportMetadata = {
  title: 'Track',
  artist: '',
  album: '',
  genre: '',
  label: '',
  key: '',
  trackNo: 0,
  discNo: 0,
  releaseYear: 0,
  djComment: '',
  fileType: 1,
  fileSize: 2000000,
  length: 50,
  bitDepth: 16,
  samplingRate: 44100,
  bitrate: 320,
  hasArtwork: false,
  bpm: 12000,
  audio: { codec: 'mp3', container: 'mp3', extension: 'mp3' }
}
const asset = {
  id: 1,
  audioPath: '/Contents/A.mp3',
  datPath: '/PIONEER/USBANLZ/P001/01234567/ANLZ0000.DAT',
  imageId: 0,
  masterDbId: 90,
  masterContentId: 99,
  bpm: meta.bpm,
  cueCount: 2,
  hasPhrase: true
}
const collection = {
  file: 'A.mp3',
  size: meta.fileSize,
  masterDbId: asset.masterDbId,
  masterContentId: asset.masterContentId,
  information: 3,
  cue: 0,
  analysis: 2,
  dateCreated: '2024-02-29',
  dateAdded: '2026-01-01'
}

it('preserves separate SQL NULL and Device Library defaults when staging new tracks', () => {
  const one = emptyUsbCatalog()
  const device = emptyUsbCatalog()
  const sql = createImportEditor(one, 'oneLibrary')
  const pdb = createImportEditor(device, 'deviceLibrary')
  const a = sql.add(meta, { ...asset, collection })
  const b = pdb.add(meta, { ...asset, collection })
  sql.setAnalysisCounter(a, true, collection)
  pdb.setAnalysisCounter(b, true, collection)
  for (const row of [a, b])
    expect(row).toMatchObject({
      dateCreated: collection.dateCreated,
      dateAdded: collection.dateAdded,
      artist_id_lyricist: 0,
      color_id: 0,
      subtitle: '',
      releaseDate: '',
      djComment: ''
    })
  for (const key of [
    'artist_id_artist',
    'artist_id_originalArtist',
    'artist_id_remixer',
    'artist_id_composer',
    'album_id',
    'genre_id',
    'label_id',
    'key_id',
    'image_id'
  ]) {
    expect(a[key]).toBeNull()
    expect(b[key]).toBe(0)
  }
  expect(a).toMatchObject({
    titleForSearch: null,
    informationUpdateCount: null,
    cueUpdateCount: null,
    analysisDataUpdateCount: null
  })
  expect(b).toMatchObject({
    titleForSearch: '',
    informationUpdateCount: 1,
    cueUpdateCount: 2,
    analysisDataUpdateCount: 1
  })
  expect(synchronizedCatalogs(device, one)).toBe(true)
})

it('shares an album across performers and keeps an explicit album artist separate', () => {
  const c = emptyUsbCatalog()
  const editor = createImportEditor(c, 'oneLibrary')
  const tags = { ...meta, album: 'Set', artist: 'First' }
  const first = editor.add(tags, asset)
  const second = editor.add({ ...tags, artist: 'Second' }, { ...asset, id: 2 })
  const third = editor.add({ ...tags, albumArtist: 'Guest' }, { ...asset, id: 3 })
  expect(first.album_id).toBe(second.album_id)
  expect(first.artist_id_artist).not.toBe(second.artist_id_artist)
  expect(first.album_id).not.toBe(third.album_id)
  expect(c.artist.every((row) => row.nameForSearch === null)).toBe(true)
  expect(c.album).toEqual([
    {
      album_id: 1,
      name: 'Set',
      nameForSearch: null,
      artist_id: null,
      image_id: null,
      isComplation: 0
    },
    { album_id: 2, name: 'Set', nameForSearch: null, artist_id: 3, image_id: null, isComplation: 0 }
  ])
  expect(editor.applyTags(third, tags)).toBe(false)
  expect(third.album_id).toBe(2)
})

it('leaves local changes alone on repeat import and increments only a changed metadata revision', () => {
  const c = emptyUsbCatalog()
  const editor = createImportEditor(c, 'oneLibrary')
  const row = editor.add(meta, asset)
  Object.assign(row, { rating: 4, djPlayCount: 11, cueUpdateCount: 5, analysisDataUpdateCount: 8 })
  const before = structuredClone(row)
  const origins = new Set<string>()
  const device = { informationUpdateCount: 3 }
  associateImport(row, undefined, origins, editor.applyTags(row, meta), device)
  expect(row).toEqual(before)
  const tags = { ...meta, title: 'New' }
  associateImport(row, undefined, origins, editor.applyTags(row, tags), device)
  expect(row).toEqual({ ...before, title: 'New', informationUpdateCount: 4 })
  associateImport(row, collection, origins, editor.applyTags(row, tags), device)
  expect(row).toEqual({ ...before, title: 'New', informationUpdateCount: 4 })
})
