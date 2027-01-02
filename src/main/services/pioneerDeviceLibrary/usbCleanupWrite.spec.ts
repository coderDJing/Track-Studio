import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { expect, it } from 'vitest'
import { generateDeviceExtension, appendExtensionTracks } from './usbDeviceGeneration'
import { testUsbCatalog } from './usbSyncFixtures'
import { UsbPdbContainer } from './usbPdbContainer'
import { pruneUsbPdbExtTracks } from './usbPdbEditor'

it('追加时保留旧扩展表，删除时只清理实际存在且布局已知的扩展记录', () => {
  const catalog = testUsbCatalog([1])
  const legacy = new UsbPdbContainer(generateDeviceExtension(catalog))
  expect(legacy.rows(6)).toHaveLength(0)
  for (const id of [1, 2]) {
    const record = Buffer.alloc(52)
    record.writeUInt32LE(0x6e0)
    record.writeUInt32LE(id, 24)
    record.set([3, 33, 34, 35, 36, 3, 3, 3, 3], 28)
    legacy.appendRow(6, record, true)
  }
  const bytes = legacy.toBuffer()
  const ids = (buffer: Buffer) => {
    const db = new UsbPdbContainer(buffer)
    return db.rows(6).map((row) => db.u32(row, 24))
  }
  const reduced = pruneUsbPdbExtTracks(bytes, [2], [1, 2])
  expect(ids(reduced)).toEqual([1])
  const singleton = { ...catalog, content: catalog.content.slice(0, 1) }
  const appended = appendExtensionTracks(reduced, singleton, catalog)
  expect(appended.equals(reduced)).toBe(true)
  expect(pruneUsbPdbExtTracks(appended, [2], [1, 2]).equals(appended)).toBe(true)
  expect(ids(pruneUsbPdbExtTracks(appended, [1], [1, 2]))).toEqual([])
  expect(() => appendExtensionTracks(bytes, catalog, singleton)).toThrow()
  expect(() => pruneUsbPdbExtTracks(bytes, [2], [1, 3])).toThrow()
  const modified = Buffer.from(bytes)
  const row = new UsbPdbContainer(bytes).rows(6)[0]
  modified.writeUInt32LE(1, row.offset + 8)
  expect(() => pruneUsbPdbExtTracks(modified, [1], [1, 2])).toThrow()
})

it('在临时双库中验证永久删除、文件变化保护、歌单归档和原始 ANLZ 找回', () => {
  const result = spawnSync(
    require('electron') as string,
    ['--require', 'tsx/cjs', path.join(import.meta.dirname, 'usbCleanupWrite.fixture.ts')],
    {
      cwd: process.cwd(),
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      windowsHide: true,
      encoding: 'utf8',
      timeout: 60000
    }
  )
  expect(result.status, result.error?.message ?? result.stdout + result.stderr).toBe(0)
}, 65000)
