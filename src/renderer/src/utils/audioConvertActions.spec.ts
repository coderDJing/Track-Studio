import { afterEach, expect, it, vi } from 'vitest'
import confirm from '@renderer/components/confirmDialog'
import {
  collectFilesForAudioConvert,
  confirmAudioConversionQuality,
  requestAudioConversion
} from './audioConvertActions'

vi.mock('@renderer/components/confirmDialog', () => ({ default: vi.fn() }))
vi.mock('@renderer/utils/translate', () => ({
  t: (key: string, values?: Record<string, unknown>) =>
    values ? `${key}:${JSON.stringify(values)}` : key
}))
afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

it('distinguishes a failed scan that must stop conversion from a successful empty scan', async () => {
  const invoke = vi
    .fn()
    .mockResolvedValueOnce({ failed: true })
    .mockResolvedValueOnce({ files: [] })
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  const lists = [{ songListPath: 'library/FilterLibrary/Playlist', songListUUID: 'playlist' }]

  await expect(collectFilesForAudioConvert(lists)).resolves.toBeNull()
  expect(confirm).toHaveBeenCalledExactlyOnceWith({
    title: 'common.error',
    content: ['playlist.scanIncomplete'],
    confirmShow: false
  })
  await expect(collectFilesForAudioConvert(lists)).resolves.toEqual([])
  expect(confirm).toHaveBeenCalledTimes(1)
})

it('explains why the conversion could not start', async () => {
  const invoke = vi
    .fn()
    .mockResolvedValueOnce([])
    .mockRejectedValue(
      new Error(
        "Error invoking remote method 'audio:convert:start': Error: AUDIO_CONVERSION_SOURCE_BUSY"
      )
    )
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  vi.mocked(confirm).mockResolvedValue('confirm')

  await expect(
    requestAudioConversion({
      files: ['/Music/a.wav'],
      options: { strategy: 'new_file', targetFormat: 'mp3' }
    })
  ).resolves.toBeNull()
  expect(confirm).toHaveBeenCalledWith({
    title: 'convert.startFailed',
    content: ['convert.sourceBusy'],
    confirmShow: false
  })
})

it('skips the quality warning for lossless exports and same-format files', async () => {
  const invoke = vi.fn().mockResolvedValue([])
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })

  await expect(
    confirmAudioConversionQuality(['/Music/a.flac', '/Music/b.mp3'], {
      targetFormat: 'mp3',
      bitrateKbps: 320
    })
  ).resolves.toBe(true)
  expect(invoke).toHaveBeenCalledExactlyOnceWith('audio:convert:assess-quality-risks', {
    files: ['/Music/a.flac'],
    targetFormat: 'mp3',
    bitrateKbps: 320
  })
  expect(confirm).not.toHaveBeenCalled()
})

it('summarizes batch risks once and lets the user continue', async () => {
  const invoke = vi.fn().mockResolvedValue([
    { filePath: '/Music/a.mp3', reasons: ['lossyToLossy', 'bitrateNotHigher'] },
    { filePath: '/Music/b.ogg', reasons: ['lossyToLossy'] }
  ])
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  vi.mocked(confirm).mockResolvedValue('confirm')

  await expect(
    confirmAudioConversionQuality(['/Music/a.mp3', '/Music/b.ogg', '/Music/c.flac'], {
      targetFormat: 'aac',
      bitrateKbps: 256
    })
  ).resolves.toBe(true)
  expect(confirm).toHaveBeenCalledExactlyOnceWith({
    title: 'convert.qualityWarningTitle',
    content: [
      'convert.qualityWarningLead:{"count":2}',
      'convert.qualityReasonCount:{"count":2,"reason":"convert.qualityReasonLossy"}',
      'convert.qualityReasonCount:{"count":1,"reason":"convert.qualityReasonBitrate"}',
      'convert.qualityWarningHint'
    ],
    confirmText: 'convert.qualityContinue',
    cancelText: 'common.cancel'
  })
})

it('does not start conversion when the quality warning is cancelled', async () => {
  const invoke = vi
    .fn()
    .mockResolvedValue([{ filePath: '/Music/a.mp3', reasons: ['lossyToLossy'] }])
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  vi.mocked(confirm).mockResolvedValue('cancel')

  await expect(
    requestAudioConversion({
      files: ['/Music/a.mp3'],
      options: { strategy: 'replace', targetFormat: 'aac', bitrateKbps: 256 }
    })
  ).resolves.toBeNull()
  expect(invoke).toHaveBeenCalledTimes(1)
  expect(invoke).toHaveBeenCalledWith('audio:convert:assess-quality-risks', {
    files: ['/Music/a.mp3'],
    targetFormat: 'aac',
    bitrateKbps: 256
  })
  expect(invoke).not.toHaveBeenCalledWith('audio:convert:start', expect.anything())
})

it('starts conversion after the user confirms a quality warning', async () => {
  const receipt = {
    jobId: 'job-1',
    summary: {},
    convertedPaths: [],
    removedSourcePaths: [],
    errors: []
  }
  const invoke = vi
    .fn()
    .mockResolvedValueOnce([{ filePath: '/Music/a.mp3', reasons: ['lossyToLossy'] }])
    .mockResolvedValueOnce(receipt)
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  vi.mocked(confirm).mockResolvedValue('confirm')

  await expect(
    requestAudioConversion({
      files: ['/Music/a.mp3'],
      options: { strategy: 'new_file', targetFormat: 'aac', bitrateKbps: 320 }
    })
  ).resolves.toEqual(receipt)
  expect(invoke).toHaveBeenNthCalledWith(2, 'audio:convert:start', {
    files: ['/Music/a.mp3'],
    options: { strategy: 'new_file', targetFormat: 'aac', bitrateKbps: 320 }
  })
})
