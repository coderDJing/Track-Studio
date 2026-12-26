import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { expect, it } from 'vitest'
import { generateDeviceExtension, appendExtensionTracks } from './usbDeviceGeneration'
import { testUsbCatalog } from './usbSyncFixtures'
import { UsbPdbContainer } from './usbPdbContainer'
import { pruneUsbPdbExtTracks } from './usbPdbEditor'

it('只对主库编号一一匹配且布局完全已知的扩展记录增删', () => {
  const catalog = testUsbCatalog([1])
  const bytes = generateDeviceExtension(catalog)
  const ids = (buffer: Buffer) => {
    const db = new UsbPdbContainer(buffer)
    return db.rows(6).map((row) => db.u32(row, 24))
  }
  const reduced = pruneUsbPdbExtTracks(bytes, [2], [1, 2])
  expect(ids(reduced)).toEqual([1])
  const singleton = { ...catalog, content: catalog.content.slice(0, 1) }
  expect(ids(appendExtensionTracks(reduced, singleton, catalog))).toEqual([1, 2])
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
