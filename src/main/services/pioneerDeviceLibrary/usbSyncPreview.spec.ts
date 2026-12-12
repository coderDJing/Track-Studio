import { it, expect } from 'vitest'
import type { UsbSyncReport } from '../../../shared/pioneerUsbSync'
import { testUsbCatalog } from './usbSyncFixtures'
import { initialUsbMerge } from './usbInitialMerge'
import { reconcileUsbCatalog } from './usbReconcile'
import { buildUsbComparison } from './usbSyncPreview'
import { catalogTree } from './usbSyncTree'
function report(): UsbSyncReport {
  return {
    state: 'separate',
    revision: 'test',
    tracks: 2,
    playlists: 1,
    conflicts: [],
    actions: ['merge']
  }
}
it('uses source metadata and matches remapped occurrences, even for colliding track and playlist IDs', () => {
  const device = testUsbCatalog([1, 2, 1]),
    one = testUsbCatalog([2, 1])
  device.content[1].title = 'Same title'
  one.content[1].title = 'Same title'
  one.content[1].path = '/Contents/other.mp3'
  one.content[1].analysisDataFilePath = '/PIONEER/USBANLZ/new/ANLZ0000.DAT'
  one.content[0].title = 'Modern title'
  one.playlist[0].playlist_id = 33
  for (const entry of one.playlist_content) entry.playlist_id = 33
  one.content[0].artist_id_artist = 6
  one.artist.push({ artist_id: 6, name: 'Artist' })
  device.content[0].rating = 2
  one.content[0].rating = 4
  const plan = initialUsbMerge(device, one)
  const data = { ...report(), deviceOnly: plan.deviceOnly, oneOnly: plan.oneOnly }
  buildUsbComparison(data, plan.conflicts, device, one, undefined, plan.ids)
  expect(data.exclusive?.device[0]).toMatchObject({ id: 2, path: '/Contents/2.mp3' })
  expect(data.exclusive?.one[0]).toMatchObject({ id: 3, path: '/Contents/other.mp3' })
  const row = data.conflicts.find((row) => row.field === 'playlist')!
  expect(row.lists?.device.map((i) => i.id)).toEqual([1, 2, 1])
  expect(row.lists?.one.map((i) => i.id)).toEqual([3, 1])
  expect(row.lists?.one[1]).toMatchObject({ title: 'Modern title', artist: 'Artist' })
  expect(row.copyName).toBe(catalogTree(plan.catalog)[1].name)
  expect(data.conflicts.find((row) => row.field === 'rating')?.versions?.one.rating).toBe(4)
})
it('includes the common order, names, member positions and previous rating only when a snapshot exists', () => {
  const device = testUsbCatalog([1, 1, 2]),
    one = testUsbCatalog([2, 1, 1]),
    base = testUsbCatalog()
  device.playlist[0].name = 'Device'
  one.playlist[0].name = 'Modern'
  device.content[0].rating = 3
  one.content[0].rating = 4
  base.content[0].rating = 2
  const plan = reconcileUsbCatalog(device, one, base)
  const data = report()
  buildUsbComparison(data, plan.conflicts, device, one, base)
  const row = data.conflicts.find((row) => row.field === 'members')!
  expect(row.lists?.base?.map((item) => item.id)).toEqual([1, 2, 1])
  expect(row.lists?.device.map((item) => item.id)).toEqual([1, 1, 2])
  expect(row.lists?.one.map((item) => item.id)).toEqual([2, 1, 1])
  expect(data.conflicts.find((row) => row.field === 'name')).toMatchObject({
    baseline: 'Set',
    device: 'Device',
    one: 'Modern'
  })
  expect(data.conflicts.find((row) => row.field === 'rating')).toMatchObject({
    baseline: '2',
    device: '3',
    one: '4'
  })
})
