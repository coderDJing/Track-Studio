import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { previewUsbImport, applyUsbImport } from './usbImport'

const device = vi.hoisted(() => ({ id: 'volume-1', open: false }))
const desktop = vi.hoisted(() => ({ songId: 0 }))
vi.mock('../rekordboxDesktopLibrary/usbSources', () => ({
  readDesktopUsbSources: async (files: { file: string; size: number }[]) =>
    desktop.songId
      ? [
          {
            ...files[0],
            masterDbId: 42,
            masterContentId: desktop.songId,
            information: 1,
            cue: 0,
            analysis: 1
          }
        ]
      : []
}))
vi.mock('./deviceDetection', () => ({
  isPioneerUsbWriteRoot: async () => true,
  canInitializePioneerLibrary: async () => true,
  readUsbImportVolume: async () => 'exFAT'
}))
vi.mock('./windowsUsbWriteProbe', () => ({
  probeWindowsUsbWriteRoot: async () => ({ eligible: true, identity: device.id }),
  isWindowsProcessRunning: async () => device.open
}))
vi.mock('./usbSongEditing', () => ({ waitForPioneerUsbEdits: async () => undefined }))
vi.mock('./importAssets', () => ({
  readUsbImportCues: async () => ({ hotCues: [], memoryCues: [] }),
  readUsbImportMetadata: async () => ({
    title: 'Test',
    artist: '',
    album: '',
    key: '',
    audio: { codec: 'MP3', extension: 'mp3', container: 'mp3' },
    length: 4
  }),
  usbImportAnlzBucket: () => 'P000/00000001',
  stageUsbImportAssets: async () => {
    throw new Error('unexpected staging')
  }
}))

describe.runIf(process.platform === 'win32')('USB import approval boundary', () => {
  let dir: string
  let input: { rootPath: string; filePaths: string[] }
  beforeEach(async () => {
    device.id = 'volume-1'
    device.open = false
    desktop.songId = 0
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-import-api-'))
    input = { rootPath: path.join(dir, 'volume'), filePaths: [path.join(dir, 'test.mp3')] }
    await fs.mkdir(input.rootPath)
    await fs.writeFile(input.filePaths[0], 'first')
  })
  afterEach(async () => {
    const names = await fs.readdir(input.rootPath)
    await fs.rm(dir, { recursive: true, force: true })
    expect(names).toEqual([])
  })
  it('keeps previews read-only, binds them to one window and refuses a swapped drive', async () => {
    const first = await previewUsbImport(input, 10)
    expect(first.state).toBe('empty')
    expect(first.scope).toBe('both')
    expect(first.warnings).toContain('unlinked')
    await expect(applyUsbImport(first.token, 11)).rejects.toThrow(/预览/)
    device.id = 'another-device'
    await expect(applyUsbImport(first.token, 10)).rejects.toThrow(/更换/)
    device.id = 'volume-1'
    await expect(applyUsbImport(first.token, 10)).rejects.toThrow(/预览/)
  })
  it('rechecks the desktop source before publication', async () => {
    desktop.songId = 50
    const first = await previewUsbImport(input, 30)
    expect(first.warnings).not.toContain('unlinked')
    desktop.songId = 51
    await expect(applyUsbImport(first.token, 30)).rejects.toThrow(/预览/)
  })
  it('rejects an out-of-date source, an earlier preview and an active editor', async () => {
    const older = await previewUsbImport(input, 20)
    const current = await previewUsbImport(input, 20)
    await expect(applyUsbImport(older.token, 20)).rejects.toThrow(/预览/)
    await fs.writeFile(input.filePaths[0], 'other')
    await expect(applyUsbImport(current.token, 20)).rejects.toThrow(/源音频/)
    const third = await previewUsbImport(input, 20)
    device.open = true
    await expect(applyUsbImport(third.token, 20)).rejects.toThrow(/rekordbox/)
  })
})
