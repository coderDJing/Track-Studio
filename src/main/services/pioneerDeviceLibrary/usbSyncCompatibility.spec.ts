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
