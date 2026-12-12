import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, reactive, ref } from 'vue'
import type { ISongInfo } from '../../../../../../types/globals'
import { createSongBeatGridMapV2FromFixedGrid } from '@shared/songBeatGridMapV2'
import { usePlaylistAnalysisPrompt } from './usePlaylistAnalysisPrompt'
import { beginImportSummary } from '@renderer/utils/importSummaryGate'

const mocks = vi.hoisted(() => ({
  prompt: vi
    .fn<typeof import('@renderer/utils/manualKeyAnalysis').promptAndQueueManualKeyAnalysisBatch>()
    .mockResolvedValue({ batchId: '', queued: 0, canceled: true }),
  invoke: vi.fn(async () => ({ filePaths: [] as string[] }))
}))

vi.mock('vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue')>()),
  onMounted: vi.fn(),
  onUnmounted: vi.fn()
}))
vi.mock('@renderer/utils/manualKeyAnalysis', async () => ({
  ...(await import('@renderer/utils/manualKeyAnalysisCompleteness')),
  promptAndQueueManualKeyAnalysisBatch: mocks.prompt
}))

const scopes: ReturnType<typeof effectScope>[] = []
const noBpmSong = (index: number): ISongInfo => ({
  filePath: `C:/music/ambient-${index}.wav`,
  fileName: `ambient-${index}.wav`,
  fileFormat: 'wav',
  cover: null,
  title: undefined,
  artist: undefined,
  album: undefined,
  duration: '03:00',
  genre: undefined,
  label: undefined,
  bitrate: undefined,
  container: undefined,
  key: '2A',
  beatGridStatus: 'no-bpm'
})

const mountPrompt = (
  songs: ISongInfo[],
  missingWaveformFilePaths: string[] = [],
  uuid = 'ambient-playlist'
) => {
  const runtime = reactive({
    libraryAreaSelected: 'library',
    manualKeyAnalysisPendingFilePaths: [] as string[],
    analysisRuntime: { available: true },
    playlistAnalysisPromptDismissedSongListUUIDs: [] as string[]
  })
  const songsAreaState = reactive({
    songListUUID: uuid,
    songInfoArr: songs,
    missingWaveformFilePaths
  })
  const scope = effectScope()
  scopes.push(scope)
  const prompt = scope.run(() =>
    usePlaylistAnalysisPrompt({ runtime, songsAreaState, isMixtapeListView: ref(false) })
  )!
  return { ...prompt, runtime, songsAreaState, scope }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke: mocks.invoke } } })
})

afterEach(() => {
  for (const scope of scopes.splice(0)) scope.stop()
  vi.unstubAllGlobals()
})

describe('playlist entry analysis prompt', () => {
  it('打开歌单时保留旧版段落，只提示确实缺少分析的曲目', async () => {
    const beatGridMap = createSongBeatGridMapV2FromFixedGrid({
      bpm: 120,
      firstBeatMs: 0,
      downbeatBeatOffset: 0
    })!
    const complete: ISongInfo = {
      ...noBpmSong(1),
      beatGridStatus: undefined,
      beatGridMap,
      energyScore: 70,
      songStructure: {
        formatVersion: 2,
        algorithmVersion: 32,
        source: 'algorithmic',
        beatGridSignature: beatGridMap.signature,
        durationSec: 180,
        sections: [
          {
            kind: 'groove',
            startSec: 0,
            endSec: 180,
            startDownbeatOrdinal: 0,
            endDownbeatOrdinal: 90,
            confidence: 0.8,
            energy: 0.7,
            low: 0.7,
            high: 0.5,
            novelty: 0.2
          }
        ]
      }
    }
    const prompt = mountPrompt([complete])
    await prompt.handleUserOpenedSongList('ambient-playlist')
    expect(mocks.prompt).not.toHaveBeenCalled()
    expect(mocks.invoke).not.toHaveBeenCalled()

    const missing = { ...complete, filePath: 'C:/music/missing.wav', songStructure: undefined }
    prompt.songsAreaState.songInfoArr.push(missing)
    await prompt.handleUserOpenedSongList('ambient-playlist')
    expect(mocks.prompt.mock.calls[0][0]).toEqual([missing.filePath])
  })

  it('waits for the import summary to close before showing analysis options', async () => {
    const finishSummary = beginImportSummary('ambient-playlist')
    const prompt = mountPrompt([{ ...noBpmSong(1), key: undefined }])
    const request = prompt.handleUserOpenedSongList('ambient-playlist', {
      forceAnalysisPrompt: true
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mocks.prompt).not.toHaveBeenCalled()
    finishSummary()
    await request
    expect(mocks.prompt).toHaveBeenCalledTimes(1)
  })

  it('does not prompt again for three completed no-BPM songs without energy or structure', async () => {
    const prompt = mountPrompt([noBpmSong(0), noBpmSong(1), noBpmSong(2)])

    await prompt.handleUserOpenedSongList('ambient-playlist')
    await prompt.handleUserOpenedSongList('ambient-playlist', { forceAnalysisPrompt: true })

    expect(mocks.prompt).not.toHaveBeenCalled()
    expect(mocks.invoke).not.toHaveBeenCalled()
    expect(prompt.playlistAnalysisActionVisible.value).toBe(false)
    expect(prompt.analysisPromptPending.value).toBe(false)
  })

  it('still prompts for genuinely missing key and waveform results in a no-BPM playlist', async () => {
    const missingKey = { ...noBpmSong(1), key: undefined }
    const missingWaveform = noBpmSong(2)
    const prompt = mountPrompt(
      [noBpmSong(0), missingKey, missingWaveform],
      [missingWaveform.filePath]
    )

    await prompt.handleUserOpenedSongList('ambient-playlist')

    expect(mocks.prompt).toHaveBeenCalledWith(
      [missingKey.filePath, missingWaveform.filePath],
      'tracks.analyzingPlaylist',
      expect.objectContaining({ missingWaveformFilePaths: [missingWaveform.filePath] })
    )
    expect(prompt.playlistAnalysisActionVisible.value).toBe(true)
  })

  it('shows only one prompt when the same playlist is checked concurrently', async () => {
    let finish!: (value: { batchId: string; queued: number; canceled: boolean }) => void
    mocks.prompt.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const song = { ...noBpmSong(1), key: undefined }
    const first = mountPrompt([song])
    const second = mountPrompt([song])
    const firstRequest = first.handleUserOpenedSongList('ambient-playlist')
    const secondRequest = second.handleUserOpenedSongList('ambient-playlist', {
      forceAnalysisPrompt: true
    })
    await vi.waitFor(() => expect(mocks.prompt).toHaveBeenCalledTimes(1))
    finish({ batchId: '', queued: 0, canceled: true })
    await Promise.all([firstRequest, secondRequest])
    expect(mocks.prompt).toHaveBeenCalledTimes(1)
  })

  it('invalidates the old request after a rapid switch away and back', async () => {
    let finish!: (value: { batchId: string; queued: number; canceled: boolean }) => void
    mocks.prompt.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const oldSong = { ...noBpmSong(1), key: undefined }
    const newSong = { ...noBpmSong(2), key: undefined }
    const prompt = mountPrompt([oldSong])
    const oldRequest = prompt.handleUserOpenedSongList('ambient-playlist')
    await vi.waitFor(() => expect(mocks.prompt).toHaveBeenCalledTimes(1))
    const shouldContinue = mocks.prompt.mock.calls[0][2]?.shouldContinue

    prompt.songsAreaState.songListUUID = 'other-playlist'
    prompt.songsAreaState.songListUUID = 'ambient-playlist'
    prompt.songsAreaState.songInfoArr = [newSong]
    const newRequest = prompt.handleUserOpenedSongList('ambient-playlist')
    expect(shouldContinue?.()).toBe(false)
    finish({ batchId: '', queued: 0, canceled: true })
    await Promise.all([oldRequest, newRequest])

    expect(mocks.prompt).toHaveBeenCalledTimes(2)
    expect(mocks.prompt.mock.calls[1][0]).toEqual([newSong.filePath])
  })

  it('keeps the analysis action available after work started elsewhere ends', async () => {
    const song = { ...noBpmSong(1), key: undefined }
    const prompt = mountPrompt([song])
    prompt.runtime.manualKeyAnalysisPendingFilePaths = [song.filePath]
    mocks.invoke.mockResolvedValueOnce({ filePaths: [song.filePath] })

    await prompt.handleUserOpenedSongList('ambient-playlist')
    expect(mocks.prompt).not.toHaveBeenCalled()
    expect(prompt.playlistAnalysisActionVisible.value).toBe(false)

    prompt.runtime.manualKeyAnalysisPendingFilePaths = []
    expect(prompt.playlistAnalysisActionVisible.value).toBe(true)
    mocks.invoke.mockResolvedValueOnce({ filePaths: [song.filePath] })
    await prompt.analyzeDismissedPlaylist()
    expect(prompt.playlistAnalysisActionVisible.value).toBe(true)
    expect(mocks.prompt).not.toHaveBeenCalled()

    await prompt.analyzeDismissedPlaylist()
    expect(mocks.prompt).toHaveBeenCalledTimes(1)
  })

  it('waits for another playlist prompt to close before opening its own', async () => {
    let finish!: (value: { batchId: string; queued: number; canceled: boolean }) => void
    mocks.prompt.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const song = { ...noBpmSong(1), key: undefined }
    const first = mountPrompt([song])
    const second = mountPrompt([song], [], 'other-playlist')
    const firstRequest = first.handleUserOpenedSongList('ambient-playlist')
    const secondRequest = second.handleUserOpenedSongList('other-playlist')
    await vi.waitFor(() => expect(mocks.prompt).toHaveBeenCalledTimes(1))
    finish({ batchId: '', queued: 0, canceled: true })
    await Promise.all([firstRequest, secondRequest])
    expect(mocks.prompt).toHaveBeenCalledTimes(2)
  })

  it('does not prompt analysis when opening a NetEase playlist or downloaded view', async () => {
    const previewSong = { ...noBpmSong(1), key: undefined, filePath: 'frkb-preview://?netease=123' }
    const playlist = mountPrompt([previewSong], [], 'netease:pl:123')
    await playlist.handleUserOpenedSongList('netease:pl:123')
    expect(mocks.prompt).not.toHaveBeenCalled()

    const downloaded = mountPrompt(
      [{ ...noBpmSong(1), key: undefined }],
      [],
      '__netease_downloaded__'
    )
    await downloaded.handleUserOpenedSongList('__netease_downloaded__')
    expect(mocks.prompt).not.toHaveBeenCalled()
  })
})
