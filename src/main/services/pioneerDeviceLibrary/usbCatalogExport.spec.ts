import { expect, it } from 'vitest'
import { patchDeviceCatalog } from './usbCatalogPatch'
import {
  addImportMembers,
  createImportEditor,
  emptyUsbCatalog,
  nextExportId
} from './usbImportCatalog'
import { readDeviceCatalog } from './usbDeviceCatalog'
import { generateDevice } from './usbDeviceGeneration'
import { UsbPdbContainer } from './usbPdbContainer'
import { catalogTree, orderedNodes } from './usbSyncTree'

function track(c: ReturnType<typeof emptyUsbCatalog>, id: number) {
  const editor = createImportEditor(c, 'deviceLibrary')
  editor.add(
    {
      title: 'Track ' + id,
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
    },
    {
      id,
      audioPath: '/Contents/' + id + '.mp3',
      datPath: '/PIONEER/USBANLZ/P001/0123456' + id + '/ANLZ0000.DAT',
      imageId: 0,
      masterDbId: 90,
      masterContentId: id,
      bpm: 12000,
      cueCount: 0,
      hasPhrase: false
    }
  )
  c.property[0].numberOfContents = c.content.length
}

it('allocates device IDs in a contiguous alias chain and avoids sparse SQL-only IDs', () => {
  const d = emptyUsbCatalog()
  d.image = [{ image_id: 19, path: '/PIONEER/Artwork/00001/a19.jpg' }]
  const sql = structuredClone(d)
  sql.image.push({ image_id: 21, path: '/PIONEER/Artwork/00002/b19.jpg' })
  expect(nextExportId(d, 'image', sql)).toBe(22)
  sql.image.push({ image_id: 20, path: '/PIONEER/Artwork/00002/b18.jpg' })
  expect(nextExportId(d, 'image', sql)).toBe(20)
  expect(nextExportId(sql, 'image')).toBe(22)
})

it('prepends a new export only inside its folder and leaves a selected playlist in place', () => {
  const c = emptyUsbCatalog()
  track(c, 1)
  const { id } = addImportMembers(c, ['Folder', 'Previous'], [1])
  addImportMembers(c, ['Outside'], [1])
  addImportMembers(c, ['Folder', 'SET'], [1, 1], undefined, true)
  addImportMembers(c, [], [1, 1], id, true)
  expect(orderedNodes(catalogTree(c)).map((n) => [n.name, n.order, n.members])).toEqual([
    ['Outside', 0, [1]],
    ['Folder', 1, []],
    ['SET', 0, [1, 1]],
    ['Previous', 1, [1, 1]]
  ])
})

it('commits tail creation, sibling shift, new tracks, counts and repeated SET positions separately', () => {
  const c = emptyUsbCatalog()
  track(c, 1)
  addImportMembers(c, ['Previous'], [1])
  const { device } = generateDevice(c)
  const before = readDeviceCatalog(device)
  const after = structuredClone(before)
  track(after, 2)
  track(after, 3)
  addImportMembers(after, ['New SET'], [2, 1, 2, 3], undefined, true)
  const published = UsbPdbContainer.preparePublication(
    patchDeviceCatalog(device, before, after),
    device
  )
  const db = new UsbPdbContainer(published)
  expect(db.playlistEventIssues()).toEqual([])
  expect(db.u32(db.rows(19)[0], 4)).toBe(3)
  expect(published.readUInt32LE(20) - device.readUInt32LE(20)).toBe(2 + 2 + 4)
  expect(published.readUInt32LE(16)).toBe(5)
  const saved = readDeviceCatalog(published)
  expect(orderedNodes(catalogTree(saved))).toEqual(orderedNodes(catalogTree(after)))
  expect(patchDeviceCatalog(published, saved, saved, undefined, new Set()).equals(published)).toBe(
    true
  )
})
