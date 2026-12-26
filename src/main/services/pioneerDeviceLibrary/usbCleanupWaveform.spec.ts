import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, writeFile, rm, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { UsbCleanupItem } from '../../../shared/pioneerUsbCleanup'
import { readCleanupWaveform } from './usbCleanupWaveform'

const mocks = vi.hoisted(() => ({ decode: vi.fn(), render: vi.fn(), load: vi.fn() }))
vi.mock('../audioDecodePool', () => ({ decodeAudioShared: mocks.decode }))
vi.mock('../persistedWaveform', () => ({ renderPersistedWaveform: mocks.render }))
vi.mock('./waveform', () => ({ loadPioneerPreviewWaveformsByDrivePath: mocks.load }))
vi.mock('../../log', () => ({ log: { error: vi.fn() } }))
let root: string
const row: UsbCleanupItem = { id: '1', kind: 'orphan', path: 'Contents/test.flac', bytes: 5 }
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'trackstudio-waveform-test-'))
  await mkdir(path.join(root, 'Contents'))
  await writeFile(path.join(root, row.path), 'audio')
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
  vi.resetAllMocks()
})

it('decodes orphan audio using a low-priority reader without creating device files', async () => {
  mocks.decode.mockResolvedValue({ mixxxWaveformData: 'bands' })
  mocks.render.mockResolvedValue({ duration: 123 })
  expect(await readCleanupWaveform(root, row)).toEqual({ duration: 123 })
  expect(mocks.decode).toHaveBeenCalledWith(
    path.join(root, row.path),
    expect.objectContaining({ priority: 'low', analyzeKey: false, needWaveform: true })
  )
  expect(mocks.render).toHaveBeenCalledWith('bands', 'listPreview')
  expect(await readdir(root)).toEqual(['Contents'])
  expect(await readdir(path.join(root, 'Contents'))).toEqual(['test.flac'])
})
it('reads native ANLZ first and rejects stale or out-of-scope files before decoding', async () => {
  mocks.load.mockResolvedValue({ items: [{ data: { style: 'rgb' } }] })
  const item = { ...row, kind: 'unassigned', analyzePath: 'PIONEER/USBANLZ/1.DAT' } as const
  expect(await readCleanupWaveform(root, item)).toEqual({ style: 'rgb' })
  await expect(readCleanupWaveform(root, { ...row, bytes: 1 })).rejects.toThrow()
  await expect(readCleanupWaveform(root, { ...row, path: '../escape.mp3' })).rejects.toThrow()
  await expect(readCleanupWaveform(root, { ...row, kind: 'backup' })).rejects.toThrow()
  expect(mocks.decode).not.toHaveBeenCalled()
})
