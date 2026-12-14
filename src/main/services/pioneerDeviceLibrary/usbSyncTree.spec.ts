import { it, expect } from 'vitest'
import { testUsbCatalog } from './usbSyncFixtures'
import { catalogTree, combineMembers, editUsbTree, storeTree } from './usbSyncTree'
import { reconcileUsbCatalog, synchronizedCatalogs } from './usbReconcile'
import { initialUsbMerge } from './usbInitialMerge'
import { generateDevice } from './usbDeviceGeneration'
import { readDeviceCatalog } from './usbDeviceCatalog'
import { patchDeviceCatalog } from './usbCatalogPatch'

it('keeps menu identities and source metadata protected when display preferences change', () => {
  const base = testUsbCatalog()
  base.category.push({ category_id: 23, menuItem_id: 18, sequenceNo: 11, isVisible: 1 })
  const one = structuredClone(base)
  one.property[0].deviceName = 'New'
  one.category[0].sequenceNo = 0
  one.category[0].isVisible = 0
  expect(reconcileUsbCatalog(base, one, base).changed).toBe(false)
  one.playlist[0].name = 'Updated'
  expect(reconcileUsbCatalog(base, one, base).changed).toBe(true)
  one.category[0].menuItem_id = 99
  expect(() => reconcileUsbCatalog(base, one, base)).toThrow()
  one.category[0].menuItem_id = 18
  one.property[0].createdDate = '2026-10-25'
  expect(() => reconcileUsbCatalog(base, one, base)).toThrow()
})

it('B6 uses the committed member order to distinguish a revert from a reorder', () => {
  const device = testUsbCatalog([1, 2]),
    one = testUsbCatalog([2, 1])
  for (const [base, expected] of [
    [one, [1, 2]],
    [device, [2, 1]]
  ] as const) {
    const result = reconcileUsbCatalog(device, one, base)
    expect(result.conflicts).toEqual([])
    expect(catalogTree(result.catalog)[0].members).toEqual(expected)
  }
})
it('B7 combines an independent rename, a reorder, a rating change and a new history', () => {
  const base = testUsbCatalog(),
    device = testUsbCatalog([1, 1, 2]),
    one = testUsbCatalog()
  one.playlist[0].name = 'New'
  device.content[0].rating = 4
  device.history = [
    { history_id: 4, name: 'Set 1', sequenceNo: 1, attribute: 0, history_id_parent: 0 }
  ]
  device.history_content = [{ history_id: 4, content_id: 1, sequenceNo: 1 }]
  const result = reconcileUsbCatalog(device, one, base)
  expect(result.conflicts).toEqual([])
  expect(catalogTree(result.catalog)[0]).toMatchObject({ name: 'New', members: [1, 1, 2] })
  expect(result.catalog.content[0].rating).toBe(4)
  expect(result.catalog.history_content).toEqual(device.history_content)
  const bytes = generateDevice(device)
  const updated = patchDeviceCatalog(bytes.device, device, result.catalog)
  expect(synchronizedCatalogs(readDeviceCatalog(updated, bytes.extended), result.catalog)).toBe(
    true
  )
})
it('requires explicit choices when both sources changed the same order and name', () => {
  const base = testUsbCatalog(),
    device = testUsbCatalog([1, 1, 2]),
    one = testUsbCatalog([2, 1, 1])
  one.playlist[0].name = 'One'
  device.playlist[0].name = 'Device'
  expect(reconcileUsbCatalog(device, one, base).conflicts.map((c) => c.field)).toEqual([
    'name',
    'members'
  ])
  const result = reconcileUsbCatalog(device, one, base, { '1:name': 'one', '1:members': 'device' })
  expect(catalogTree(result.catalog)[0]).toMatchObject({ name: 'One', members: [1, 1, 2] })
  expect(() => reconcileUsbCatalog(device, one, base, { unknown: 'one' })).toThrow()
})
it('preserves two versions on an initial merge and remaps track IDs and history references', () => {
  const device = testUsbCatalog([1, 2]),
    one = testUsbCatalog([2, 1])
  one.content[1].path = '/Contents/other.mp3'
  one.content[1].analysisDataFilePath = '/PIONEER/USBANLZ/new/ANLZ0000.DAT'
  one.history = [{ history_id: 1, name: 'Show', sequenceNo: 1, attribute: 0, history_id_parent: 0 }]
  one.history_content = [{ history_id: 1, content_id: 2, sequenceNo: 1 }]
  const preview = initialUsbMerge(device, one)
  expect(preview).toMatchObject({ oneOnly: 1, deviceOnly: 1, conflicts: [{ allowBoth: true }] })
  const merged = initialUsbMerge(device, one, { 'playlist:1': 'both' }).catalog
  expect(catalogTree(merged).map((x) => [x.name, x.members])).toEqual([
    ['Set', [1, 2]],
    ['Set (1)', [3, 1]]
  ])
  expect(merged.history_content[0].content_id).toBe(3)
})
it('keeps the remapped OneLibrary cover on the matching playlist or its separate copy', () => {
  const device = testUsbCatalog()
  const one = testUsbCatalog()
  device.image.push({ image_id: 1, path: '/PIONEER/Artwork/old.jpg' })
  one.image.push({ image_id: 1, path: '/PIONEER/Artwork/cover.jpg' })
  one.playlist[0].image_id = 1
  const merged = initialUsbMerge(device, one).catalog
  expect(merged.playlist[0].image_id).toBe(2)
  expect(merged.image[1]).toEqual({ image_id: 2, path: '/PIONEER/Artwork/cover.jpg' })
  one.playlist_content.pop()
  for (const choice of ['one', 'device', 'both'] as const) {
    const { catalog } = initialUsbMerge(device, one, { 'playlist:1': choice })
    expect(catalogTree(catalog).map((node) => node.image)).toEqual(choice === 'both' ? [0, 2] : [2])
  }
  one.image.length = 0
  expect(() => initialUsbMerge(device, one)).toThrow(/image:1/)
})
it('refuses a foreign snapshot, lost tags and analysis shared by different audio', () => {
  const a = testUsbCatalog(),
    foreign = testUsbCatalog()
  foreign.content[1].masterContentId = 99
  expect(() => reconcileUsbCatalog(a, a, foreign)).toThrow()
  const tagged = testUsbCatalog()
  tagged.myTag.push({
    myTag_id: 12,
    name: 'Warmup',
    sequenceNo: 1,
    myTag_id_parent: 0,
    attribute: 0
  })
  expect(() => reconcileUsbCatalog(a, tagged, tagged)).toThrow()
  const broken = testUsbCatalog()
  broken.content[0].analysisDataFilePath = broken.content[1].analysisDataFilePath
  expect(() => reconcileUsbCatalog(broken, a, a)).toThrow()
})
it('edits folders, sibling order and nested playlists with PDB readback and cycle guards', () => {
  const c = testUsbCatalog(),
    before = generateDevice(c)
  const next = structuredClone(c)
  let nodes = editUsbTree(catalogTree(c), {
    type: 'create',
    parentId: 0,
    name: '演出',
    isFolder: true
  })
  nodes = editUsbTree(nodes, { type: 'create', parentId: 2, name: 'New', isFolder: false })
  nodes = editUsbTree(nodes, { type: 'move', id: 1, expectedName: 'Set', parentId: 2, beforeId: 3 })
  nodes = editUsbTree(nodes, { type: 'rename', id: 1, expectedName: 'Set', name: '开场' })
  expect(() =>
    editUsbTree(nodes, { type: 'move', id: 2, expectedName: '演出', parentId: 2 })
  ).toThrow()
  expect(() =>
    editUsbTree(nodes, { type: 'rename', id: 1, expectedName: 'Set', name: 'Encore' })
  ).toThrow()
  storeTree(next, nodes)
  const bytes = patchDeviceCatalog(before.device, c, next)
  expect(catalogTree(readDeviceCatalog(bytes, before.extended))).toEqual(nodes)
})

it('retains the selected occurrence when the other library adds an unrelated member', () => {
  const base = [1, 2, 1]
  expect(combineMembers([1, 2], [1, 2, 1, 3], base)).toEqual([1, 2, 3])
  expect(combineMembers([1, 2, 1, 3], [2, 1], base)).toEqual([2, 1, 3])
  expect(combineMembers([1, 2], [2, 1], base)).toBeUndefined()
  expect(combineMembers([1, 2], [2, 1, 1], base)).toBeUndefined()
})
