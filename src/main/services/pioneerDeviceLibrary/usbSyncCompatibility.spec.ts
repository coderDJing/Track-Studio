import { expect, it } from 'vitest'
import { testUsbCatalog } from './usbSyncFixtures'
import { catalogDigest } from './usbCatalog'
import { sameSyncContent, deviceMergeView } from './usbSyncComparison'
import { synchronizedCatalogs, reconcileUsbCatalog } from './usbReconcile'
import { initialUsbMerge } from './usbInitialMerge'
import { generateDevice } from './usbDeviceGeneration'
import { planDisk } from './usbSyncDisk'
import { mapUsbFiles, withUsbProgress } from './usbProgress'

it('ignores only local preferences and counters without changing exact proofs', () => {
  const base = testUsbCatalog()
  base.menuItem.push({ menuItem_id: 1, kind: 1, name: 'Title' })
  const one = structuredClone(base)
  one.property[0].backGroundColorType = 2
  one.property[0].appVersion = '70301'
  one.content[0].djPlayCount = 13
  one.content[0].cueUpdateCount = 5
  one.content[0].titleForSearch = 'test'
  one.menuItem[0].name = '曲名'
  expect(catalogDigest(one)).not.toEqual(catalogDigest(base))
  expect(sameSyncContent(one, base)).toBe(true)
  expect(reconcileUsbCatalog(base, one, base).changed).toBe(false)
  one.menuItem[0].kind = 3
  expect(sameSyncContent(one, base)).toBe(false)
  expect(() => reconcileUsbCatalog(base, one, base)).toThrow(/menuItem/)
  one.property[0].appVersion = '99999'
  expect(() => sameSyncContent(one, base)).toThrow(/版本/)
})

it('accepts the native close preferences on a six-column export with a real snapshot', () => {
  const base = testUsbCatalog()
  base.category.push({ category_id: 1, menuItem_id: 2, isVisible: 1, sequenceNo: 1 })
  base.sort.push({
    sort_id: 0,
    menuItem_id: 2,
    isVisible: 1,
    sequenceNo: 1,
    isSelectedAsSubColumn: 0
  })
  const one = structuredClone(base)
  one.property[0].deviceName = 'Stage'
  one.category[0].isVisible = 0
  one.sort[0].isVisible = 0
  one.sort[0].sequenceNo = 0
  const disk = {
    root: '',
    stage: '',
    directory: '',
    revision: 'test',
    errors: [],
    legacyOne: true,
    hashes: new Map([['exportSyncCore.db', 'real']]),
    base,
    one,
    device: structuredClone(base),
    ext: Buffer.from('test')
  }
  const result = planDisk(disk)
  expect(result.report.state).toBe('unified')
  expect(result.catalog?.property[0].deviceName).toBe('Stage')
  expect(result.catalog?.sort).toEqual(one.sort)
  expect(result.catalog?.category).toEqual(one.category)
  expect(planDisk({ ...disk, recoveredBase: true }).report.state).toBe('protected')
  for (const [table, key, value] of [
    ['property', 'backGroundColorType', 7],
    ['content', 'title', 'changed'],
    ['content', 'cueUpdateCount', 12345],
    ['category', 'menuItem_id', 4],
    ['sort', 'sequenceNo', -2],
    ['sort', 'isVisible', 3]
  ] as const) {
    const changed = structuredClone(one)
    changed[table][0][key] = value
    expect(planDisk({ ...disk, one: changed }).report.state).toBe('protected')
  }
})

it('preserves first-mount My Tag initialization and the SQL-only KEY subcolumn', () => {
  const base = testUsbCatalog()
  base.sort.push({
    sort_id: 12,
    menuItem_id: 11,
    isVisible: 1,
    sequenceNo: 1,
    isSelectedAsSubColumn: 0
  })
  const device = structuredClone(base)
  device.property[0].myTagMasterDBID = 0xf0000001
  device.myTag.push(
    { myTag_id: 1, myTag_id_parent: 0, sequenceNo: 0, attribute: 1, name: 'Genre' },
    { myTag_id: 88, myTag_id_parent: 1, sequenceNo: 0, attribute: 0, name: 'House' }
  )
  const one = structuredClone(device)
  one.myTag.reverse()
  one.sort[0].isSelectedAsSubColumn = 1
  const disk = {
    root: '',
    stage: '',
    directory: '',
    revision: 'test',
    errors: [],
    legacyOne: true,
    hashes: new Map([['exportSyncCore.db', 'real']]),
    base,
    one,
    device,
    ext: Buffer.from('test')
  }
  const before = catalogDigest(base)
  const result = planDisk(disk)
  expect(result.report.state).toBe('pending')
  expect(result.report.conflicts).toEqual([])
  expect(catalogDigest(result.catalog!)).toBe(catalogDigest(one))
  expect(catalogDigest(base)).toBe(before)
  expect(planDisk({ ...disk, base: structuredClone(one) }).report.state).toBe('unified')
  expect(planDisk({ ...disk, recoveredBase: true }).report.state).toBe('protected')
  for (const mutate of [
    (d: typeof disk) => (d.one.myTag[0].name = 'Different'),
    (d: typeof disk) => (d.device.property[0].myTagMasterDBID = 2),
    (d: typeof disk) => (d.base.property[0].myTagMasterDBID = 1),
    (d: typeof disk) => (d.one.content[0].cueUpdateCount = 123),
    (d: typeof disk) => (d.one.sort[0].isSelectedAsSubColumn = 2),
    (d: typeof disk) => (d.one.sort[0].sequenceNo = 2),
    (d: typeof disk) => (d.device.sort[0].isVisible = 0),
    (d: typeof disk) => d.base.myTag.push(d.device.myTag[0]),
    (d: typeof disk) => {
      for (const live of [d.device, d.one]) live.myTag_content.push({ myTag_id: 88, content_id: 1 })
    },
    (d: typeof disk) => {
      for (const live of [d.device, d.one]) live.playlist_content.pop()
    }
  ]) {
    const copy = structuredClone(disk)
    mutate(copy)
    expect(planDisk(copy).report.state).toBe('protected')
  }
})

it('compares actual membership order including repeats, retaining valid sparse indices', () => {
  const base = testUsbCatalog()
  const one = structuredClone(base)
  one.playlist_content.forEach((row, i) => (row.sequenceNo = 6 + i * 2))
  expect(synchronizedCatalogs(base, one)).toBe(true)
  expect(reconcileUsbCatalog(base, one, base).changed).toBe(false)
  one.playlist_content[0].sequenceNo = 9
  expect(synchronizedCatalogs(base, one)).toBe(false)
  expect(reconcileUsbCatalog(base, one, base).changed).toBe(true)
  one.playlist_content[0].sequenceNo = 8
  expect(() => sameSyncContent(one, base)).toThrow(/序号/)
})

it('requires an explicit source choice for a conflicting track and preserves local statistics', () => {
  const device = testUsbCatalog()
  const one = structuredClone(device)
  one.content[0].title = 'Modern'
  one.content[0].masterContentId = 999
  one.content[0].titleForSearch = 'modern'
  one.content[0].djPlayCount = 24
  device.content[0].djPlayCount = 6
  const plan = initialUsbMerge(device, one)
  expect(plan.conflicts.map((c) => c.key)).toEqual(['metadata:1'])
  const { catalog } = initialUsbMerge(device, one, { 'metadata:1': 'one' })
  expect(catalog.content[0]).toMatchObject({
    title: 'Modern',
    masterContentId: 999,
    djPlayCount: 24,
    titleForSearch: 'modern'
  })
  expect(deviceMergeView(catalog, device).content[0].djPlayCount).toBe(6)
  expect(initialUsbMerge(device, one, { 'metadata:1': 'device' }).catalog.content[0].title).toBe(
    device.content[0].title
  )
})

it('preserves paired cover files and flags changed artist names even with the same ID', () => {
  const device = testUsbCatalog()
  device.artist.push({ artist_id: 8, name: 'Original', nameForSearch: '' })
  device.content[0].artist_id_artist = 8
  device.image.push({ image_id: 1, path: '/PIONEER/Artwork/00001/a1.jpg' })
  device.content[0].image_id = 1
  const one = structuredClone(device)
  one.image[0].path = '/PIONEER/Artwork/00001/b1.jpg'
  const { catalog } = initialUsbMerge(device, one)
  expect(catalog.image).toEqual(one.image)
  expect(deviceMergeView(catalog, device).image).toEqual(device.image)
  expect(synchronizedCatalogs(device, catalog)).toBe(true)
  one.artist[0].name = 'Changed'
  expect(synchronizedCatalogs(device, one)).toBe(false)
  expect(() => reconcileUsbCatalog(device, one, one)).toThrow(/artist_id_artist/)
  expect(initialUsbMerge(device, one).conflicts[0].one).toContain('Changed')
  const picked = initialUsbMerge(device, one, { 'metadata:1': 'one' }).catalog
  expect(picked.artist.find((r) => r.artist_id === picked.content[0].artist_id_artist)?.name).toBe(
    'Changed'
  )
})

it('refuses to declare differing album relationships or ordinary PDB cues synchronized', () => {
  const base = testUsbCatalog()
  const device = structuredClone(base)
  device.content[0].album_id = 9
  expect(synchronizedCatalogs(device, base)).toBe(false)
  expect(() => reconcileUsbCatalog(device, base, base)).toThrow(/album_id/)
  device.content[0].album_id = base.content[0].album_id
  device.cue.push({ cue_id: 10, kind: 1, content_id: 1, inUsec: 1000, outUsec: 1000 })
  expect(() => reconcileUsbCatalog(device, base, base)).toThrow(/标点/)
})

it('rejects unrepresentable cues before requesting a device rebuild', () => {
  const one = testUsbCatalog()
  one.cue.push({ cue_id: 1, kind: 1, content_id: 1, inUsec: 123456, outUsec: 123456 })
  const disk = {
    root: '',
    stage: '',
    directory: '',
    hashes: new Map<string, string | null>(),
    one,
    errors: [],
    revision: 'test'
  }
  expect(planDisk(disk, {}, true).report).toMatchObject({
    state: 'protected',
    actions: [],
    detail: expect.stringContaining('标点')
  })
  const device = testUsbCatalog()
  expect(
    planDisk({ ...disk, device, pdb: generateDevice(device).device }, {}, true).report.state
  ).toBe('protected')
})

it('keeps the original digest order and drains pending reads on cancellation', async () => {
  const flag = new Int32Array(new SharedArrayBuffer(4))
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
  const result = await mapUsbFiles(
    [5, 1, 2],
    'files',
    async (n) => {
      await sleep(n)
      return n
    },
    2
  )
  expect(result).toEqual([5, 1, 2])
  let active = 0,
    started = 0
  await expect(
    withUsbProgress(
      (update) => {
        if ('completed' in update && update.completed === 0) Atomics.store(flag, 0, 1)
      },
      () =>
        mapUsbFiles(
          [1, 2, 3, 4],
          'undoCheck',
          async (n) => {
            active++
            started++
            await sleep(n)
            active--
          },
          2
        ),
      flag
    )
  ).rejects.toThrow(/取消/)
  expect(active).toBe(0)
  expect(started).toBeLessThanOrEqual(2)
})
