// pnpm exec vitest run src/shared/usbOrder.spec.ts
import { describe, it, expect } from 'vitest'
import { parseUsbOrderFile, remapOrderKeys, usbOrderKeys, type UsbOrderSource } from './usbOrder'
const source: UsbOrderSource = {
  rootPath: 'E:\\',
  usbUuid: 'test',
  libraryType: 'deviceLibrary',
  playlistId: 7
}
const rows = [1, 2, 1].map((trackId) => ({
  trackId,
  filePath: 'E:\\Contents\\' + trackId + '.wav'
}))
const order = usbOrderKeys(source.rootPath, rows)
const file = {
  version: 1,
  kind: source.libraryType,
  playlistId: 7,
  order,
  prefs: {
    mode: 'peak',
    priority: 'harmonic',
    harmonyMode: 'mood',
    openerKey: order[0],
    closerKey: order[2],
    blocks: [{ id: 'ab', itemIds: order.slice(0, 2) }]
  }
}
describe('Track Go / Track Studio order settings', () => {
  it('uses the same identity on Windows and macOS and ignores a stale order', () => {
    expect(order).toEqual([
      '1:1:2:/Contents/1.wav',
      '2:1:1:/Contents/2.wav',
      '1:2:2:/Contents/1.wav'
    ])
    expect(
      usbOrderKeys(
        '/Volumes/Music',
        rows.map((r) => ({ ...r, filePath: r.filePath.replace('E:', '/Volumes/Music') }))
      )
    ).toEqual(order)
    expect(parseUsbOrderFile(file, source, order)).toEqual(file.prefs)
    expect(parseUsbOrderFile(file, source, [...order].reverse())).toBeNull()
    expect(parseUsbOrderFile(file, { ...source, libraryType: 'oneLibrary' }, order)).toBeNull()
    expect(parseUsbOrderFile({ ...file, version: 2 }, source, order)).toBeNull()
    expect(() => usbOrderKeys('E:', [{ trackId: 1, filePath: 'E:/../other' }])).toThrow()
  })
  it('rejects overlapping blocks and duplicate pin identity', () => {
    for (const delta of [
      { openerKey: order[2] },
      { blocks: [...file.prefs.blocks, ...file.prefs.blocks] },
      { blocks: [{ id: 'gap', itemIds: [order[0], order[2]] }] }
    ]) {
      expect(
        parseUsbOrderFile({ ...file, prefs: { ...file.prefs, ...delta } }, source, order)
      ).toBeNull()
    }
  })
  it('renumbers repeated occurrences and translates undo after crossing', () => {
    const after = usbOrderKeys(source.rootPath, [rows[2], rows[0], rows[1]])
    const map = remapOrderKeys(order, [order[2], order[0], order[1]], after)
    expect(order.map(map)).toEqual([after[1], after[2], after[0]])
    expect(() => remapOrderKeys(order, [order[0], order[0], order[1]], after)).toThrow()
  })
})
