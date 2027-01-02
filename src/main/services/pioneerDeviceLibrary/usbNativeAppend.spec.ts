import { describe, expect, it } from 'vitest'
import { type UsbCatalog } from './usbCatalog'
import { planDisk } from './usbSyncDisk'
import { testUsbCatalog } from './usbSyncFixtures'
import { verifiedNativeAppend } from './usbNativeAppend'

function appended() {
  const base = testUsbCatalog()
  const one = structuredClone(base)
  one.content.push({
    ...one.content[0],
    content_id: 3,
    masterDbId: 900,
    masterContentId: 800,
    path: '/Contents/added.mp3',
    fileName: 'added.mp3',
    analysisDataFilePath: '/PIONEER/USBANLZ/P001/00000100/ANLZ0000.DAT'
  })
  one.property[0].numberOfContents = 3
  one.playlist[0].sequenceNo = 1
  one.playlist.push({ ...one.playlist[0], name: 'New', playlist_id: 2, sequenceNo: 0 })
  one.playlist_content.push({ playlist_id: 2, content_id: 3, sequenceNo: 1 })
  return {
    root: '',
    stage: '',
    directory: '',
    revision: 'test',
    errors: [],
    hashes: new Map([['exportSyncCore.db', 'on-disk']]),
    base,
    one,
    device: structuredClone(one),
    ext: Buffer.from('test')
  }
}

describe('a playlist appended to both live libraries with an older snapshot', () => {
  it('retains the live order and requests a snapshot refresh before the next edit', () => {
    const disk = appended()
    const before = appended()
    const result = planDisk(disk)
    expect(result.report.detail).toBeUndefined()
    expect(result.report.state).toBe('pending')
    expect(result.report.actions).toEqual(['sync'])
    expect(result.catalog?.content).toHaveLength(3)
    expect(result.catalog?.playlist.find((r) => r.playlist_id === 2)?.sequenceNo).toBe(0)
    expect(disk).toEqual(before)
  })

  it('does not infer an extension from a local checkpoint or a missing companion', () => {
    const disk = appended()
    expect(planDisk({ ...disk, recoveredBase: true }).report.state).toBe('protected')
    expect(planDisk({ ...disk, ext: undefined }).report.state).toBe('protected')
    expect(planDisk({ ...disk, errors: ['bad source'] }).report.state).toBe('protected')
  })

  it('rejects changes in the previous generation even if both live catalogs agree', () => {
    const mutate: ((c: UsbCatalog) => void)[] = [
      (c) => {
        c.content[0].title = 'Other'
      },
      (c) => {
        c.content[0].rating = 4
      },
      (c) => {
        c.content[0].analysisDataFilePath = '/new.DAT'
      },
      (c) => {
        c.playlist[0].name = 'Other'
      },
      (c) => {
        c.playlist_content[0].content_id = 2
      },
      (c) => {
        c.playlist_content.pop()
      },
      (c) => {
        c.content[2].path = c.content[0].path
      },
      (c) => {
        c.content[2].masterDbId = 0
      },
      (c) => {
        c.property[0].createdDate = '1999-01-01'
      }
    ]
    for (const edit of mutate) {
      const disk = appended()
      edit(disk.one)
      disk.device = structuredClone(disk.one)
      expect(verifiedNativeAppend(disk.device, disk.one, disk.base)).toBe(false)
      expect(planDisk(disk).report.state).toBe('protected')
    }
  })

  it('will not promote a mismatch between the two live catalogs', () => {
    const disk = appended()
    disk.device.content[2].masterContentId = 900
    expect(planDisk(disk).report.state).toBe('protected')
  })

  it('accepts only the complete SQL re-export flag pair with matching source and analysis', () => {
    const disk = appended()
    disk.base = structuredClone(disk.one)
    for (const c of [disk.base, disk.one, disk.device]) {
      Object.assign(c.content[2], { analysedBits: 41, contentLink: 0x0c0700 })
    }
    disk.one.content[2].analysedBits = 105
    expect(planDisk(disk).report.state).toBe('protected')
    disk.one.content[2].contentLink = 0x0d0700
    const result = planDisk(disk)
    expect(result.report.state).toBe('pending')
    expect(result.catalog?.content[2].contentLink).toBe(0x0d0700)
    expect(disk.device.content[2].contentLink).toBe(0x0c0700)
    for (const change of [
      { analysedBits: 41 },
      { contentLink: 0x0e0700 },
      { masterContentId: 801 },
      { analysisDataUpdateCount: 4 },
      { analysisDataFilePath: '/PIONEER/USBANLZ/P002/00000001/ANLZ0000.DAT' }
    ]) {
      const one = structuredClone(disk.one)
      Object.assign(one.content[2], change)
      expect(planDisk({ ...disk, one }).report.state).toBe('protected')
    }
  })
})
