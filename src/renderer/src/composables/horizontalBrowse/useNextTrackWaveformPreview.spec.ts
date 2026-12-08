import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, reactive, ref, shallowRef } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import type { ISongsAreaPaneRuntimeState, useRuntimeStore } from '@renderer/stores/runtime'
import emitter from '@renderer/utils/mitt'
import libraryUtils from '@renderer/utils/libraryUtils'
import { qqPlaylistUuid } from '@shared/qqMusic'
import { RECORDING_LIBRARY_UUID } from '@shared/recordingLibrary'
import { nextTrackSongId, type NextTrackMatch } from './horizontalBrowseNextTrackRanking'
import {
  resolveNextTrackWaveformSessionMeta,
  useNextTrackWaveformPreview,
  type NextTrackWaveformSessionMeta
} from './useNextTrackWaveformPreview'

const lifecycle = vi.hoisted(() => ({ cleanup: [] as Array<() => void> }))
vi.mock('vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue')>()),
  onBeforeUnmount: (callback: () => void) => lifecycle.cleanup.push(callback)
}))
vi.mock('@renderer/stores/runtime', () => ({ useRuntimeStore: () => runtime }))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
vi.mock('@renderer/workers/songListWaveformPreview.workerClient', () => ({
  createSongListWaveformPreviewWorker: () => ({
    postMessage: vi.fn(),
    addEventListener: vi.fn(),
    terminate: vi.fn()
  })
}))
vi.mock('@renderer/pages/modules/songsArea/SongListRows/waveformPreviewIpcSubscriptions', () => ({
  subscribeWaveformUpdated: () => () => {},
  subscribePioneerPreviewWaveformItem: () => () => {},
  subscribePioneerPreviewWaveformDone: () => () => {}
}))

const runtime = reactive({
  libraryAreaSelected: 'CuratedLibrary',
  libraryTree: { uuid: 'root-tree' },
  setting: { waveformMode: 'half', themeMode: 'dark', accentColor: '#0078d4' },
  pioneerDeviceLibrary: { selectedSourceKind: undefined }
})

const makeSong = (filePath: string, overrides: Partial<ISongInfo> = {}): ISongInfo => ({
  filePath,
  fileName: filePath.split(/[\\/]/).pop() || 'track.mp3',
  fileFormat: 'mp3',
  cover: null,
  title: 'Track',
  artist: 'Artist',
  album: undefined,
  duration: '04:00',
  genre: undefined,
  label: undefined,
  bitrate: undefined,
  container: undefined,
  bpm: 128,
  key: '8A',
  ...overrides
})

const makeMatch = (song: ISongInfo): NextTrackMatch => ({
  id: nextTrackSongId(song),
  song,
  bpm: 128,
  speedChange: 0,
  tempoMultiplier: 1,
  keyMatch: 'same',
  energyDifference: 0,
  overlapBars: 16,
  gridNeedsReview: false,
  tempoVaries: false,
  transitionEnergyDifference: 0
})

const makePaneState = (
  overrides: Partial<ISongsAreaPaneRuntimeState> = {}
): ISongsAreaPaneRuntimeState => ({
  songListUUID: 'curated-list-1',
  songInfoArr: [],
  missingWaveformFilePaths: [],
  totalSongCount: 0,
  selectedSongFilePath: [],
  scrollTop: 0,
  scrollLeft: 0,
  searchQuery: '',
  compatibleKeyOnly: false,
  columnCacheByMode: {},
  ...overrides
})

describe('useNextTrackWaveformPreview', () => {
  const invoke = vi.fn()
  const scopes: ReturnType<typeof effectScope>[] = []

  beforeEach(() => {
    lifecycle.cleanup.length = 0
    invoke.mockReset()
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'check-path-exists') return true
      return { items: [] }
    })
    vi.stubGlobal('window', {
      devicePixelRatio: 1,
      electron: { ipcRenderer: { invoke, send: vi.fn() } }
    })
    vi.stubGlobal('getComputedStyle', () => ({
      getPropertyValue: () => '#151515'
    }))
    vi.stubGlobal('requestAnimationFrame', () => 1)
    vi.stubGlobal('cancelAnimationFrame', () => {})
  })

  afterEach(() => {
    for (const callback of lifecycle.cleanup.splice(0)) callback()
    for (const scope of scopes.splice(0)) scope.stop()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('resolves waveform session metadata across local, recording, QQ, and DJ playlists', () => {
    vi.spyOn(libraryUtils, 'findDirPathByUuid').mockImplementation((uuid: string) =>
      uuid === 'curated-list-1' ? 'library/CuratedLibrary/House' : ''
    )
    vi.spyOn(libraryUtils, 'getLibraryTreeByUUID').mockReturnValue(null)

    expect(
      resolveNextTrackWaveformSessionMeta(
        runtime as unknown as ReturnType<typeof useRuntimeStore>,
        makePaneState({ songListUUID: 'curated-list-1' })
      )
    ).toEqual({
      sourceLibraryName: 'CuratedLibrary',
      songListRootDir: 'library/CuratedLibrary/House',
      externalWaveformRootPath: undefined,
      isDjPlaylist: false
    })

    expect(
      resolveNextTrackWaveformSessionMeta(
        runtime as unknown as ReturnType<typeof useRuntimeStore>,
        makePaneState({ songListUUID: RECORDING_LIBRARY_UUID })
      )
    ).toEqual({
      sourceLibraryName: 'RecordingLibrary',
      songListRootDir: 'library/RecordingLibrary',
      externalWaveformRootPath: undefined,
      isDjPlaylist: false
    })

    expect(
      resolveNextTrackWaveformSessionMeta(
        runtime as unknown as ReturnType<typeof useRuntimeStore>,
        makePaneState({ songListUUID: qqPlaylistUuid('12345') })
      )
    ).toMatchObject({
      sourceLibraryName: 'QqMusicLibrary',
      isDjPlaylist: false
    })

    expect(
      resolveNextTrackWaveformSessionMeta(
        runtime as unknown as ReturnType<typeof useRuntimeStore>,
        makePaneState({
          songListUUID: 'usb:playlist-9',
          djPlaylist: {
            externalKind: null,
            browser: {
              selectedSourceKey: 'usb-1',
              selectedSourceKind: 'usb',
              selectedSourceName: 'USB',
              selectedSourceRootPath: 'E:/',
              selectedLibraryType: 'deviceLibrary',
              selectedPlaylistId: 9,
              treeNodes: [],
              loading: false,
              visibleSongCount: 1,
              pendingAnalysisCount: 0,
              firstPendingAnalysisFilePath: '',
              visibleAnalysisProgressCount: 0
            }
          }
        })
      )
    ).toEqual({
      sourceLibraryName: 'PioneerDeviceLibrary',
      songListRootDir: 'library/PioneerDeviceLibrary',
      externalWaveformRootPath: 'E:/',
      isDjPlaylist: true
    })
  })

  it('starts audition at clicked waveform position, jumps to Hot Cues, and stops on panel close', async () => {
    const song = makeSong('D:/Music/next-1.mp3', { duration: '04:00' })
    const match = makeMatch(song)
    const isOpen = ref(true)
    const session = shallowRef<
      ({ pane: 'single'; sourceList: string } & NextTrackWaveformSessionMeta) | null
    >({
      pane: 'single',
      sourceList: 'curated-list-1',
      sourceLibraryName: 'CuratedLibrary',
      songListRootDir: 'library/CuratedLibrary/House',
      externalWaveformRootPath: undefined,
      isDjPlaylist: false
    })

    const playEvents: unknown[] = []
    const stopEvents: unknown[] = []
    const onPlay = (payload: unknown) => playEvents.push(payload)
    const onStop = (payload: unknown) => stopEvents.push(payload)
    emitter.on('waveform-preview:play', onPlay)
    emitter.on('waveform-preview:stop', onStop)

    try {
      const scope = effectScope()
      scopes.push(scope)
      const preview = scope.run(() =>
        useNextTrackWaveformPreview({
          isOpen,
          session,
          visibleEntries: ref([{ match, index: 0 }]),
          actualVisibleStartIndex: ref(0),
          actualVisibleEndIndex: ref(1),
          renderWidth: ref(680),
          onPruneMissingMatch: vi.fn()
        })
      )!

      const fakeCanvas = {
        clientWidth: 400,
        clientHeight: 26,
        getContext: () => null,
        getBoundingClientRect: () => ({ left: 100, width: 400 })
      } as unknown as HTMLCanvasElement
      preview.setWaveformCanvasRef(`panel:${match.id}`, song.filePath, fakeCanvas)

      await preview.handleWaveformClick(song, { button: 0, clientX: 200 } as MouseEvent)
      expect(playEvents).toHaveLength(1)
      expect(playEvents[0]).toMatchObject({
        filePath: 'D:/Music/next-1.mp3',
        startPercent: 0.25,
        sourceLibraryName: 'CuratedLibrary',
        sourceSongListUUID: 'curated-list-1',
        sourcePane: 'single'
      })

      await preview.handleWaveformHotCueClick(song, 60)
      expect(playEvents).toHaveLength(2)
      expect(playEvents[1]).toMatchObject({
        filePath: 'D:/Music/next-1.mp3',
        startPercent: 0.25
      })

      isOpen.value = false
      preview.stopOwnedPreview()
      expect(stopEvents).toEqual([{ reason: 'explicit' }])
    } finally {
      emitter.off('waveform-preview:play', onPlay)
      emitter.off('waveform-preview:stop', onStop)
    }
  })

  it('prunes missing DJ playlist tracks instead of starting audition', async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'check-path-exists') return false
      return { items: [] }
    })
    const song = makeSong('E:/Contents/missing.mp3')
    const match = makeMatch(song)
    const pruned = vi.fn()
    const playEvents: unknown[] = []
    const onPlay = (payload: unknown) => playEvents.push(payload)
    emitter.on('waveform-preview:play', onPlay)

    try {
      const scope = effectScope()
      scopes.push(scope)
      const preview = scope.run(() =>
        useNextTrackWaveformPreview({
          isOpen: ref(true),
          session: shallowRef({
            pane: 'single' as const,
            sourceList: 'usb:1',
            sourceLibraryName: 'PioneerDeviceLibrary',
            songListRootDir: 'library/PioneerDeviceLibrary',
            externalWaveformRootPath: 'E:/',
            isDjPlaylist: true
          }),
          visibleEntries: ref([{ match, index: 0 }]),
          actualVisibleStartIndex: ref(0),
          actualVisibleEndIndex: ref(1),
          renderWidth: ref(680),
          onPruneMissingMatch: pruned
        })
      )!

      await preview.handleWaveformClick(song, { button: 0, clientX: 150 } as MouseEvent)
      expect(song.fileMissing).toBe(true)
      expect(pruned).toHaveBeenCalledWith(match.id)
      expect(playEvents).toHaveLength(0)
    } finally {
      emitter.off('waveform-preview:play', onPlay)
    }
  })
})
