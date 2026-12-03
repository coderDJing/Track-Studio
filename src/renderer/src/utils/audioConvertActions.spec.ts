import { afterEach, expect, it, vi } from 'vitest'
import confirm from '@renderer/components/confirmDialog'
import { collectFilesForAudioConvert, requestAudioConversion } from './audioConvertActions'

vi.mock('@renderer/components/confirmDialog', () => ({ default: vi.fn() }))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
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
    .mockRejectedValue(
      new Error(
        "Error invoking remote method 'audio:convert:start': Error: AUDIO_CONVERSION_SOURCE_BUSY"
      )
    )
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })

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
