// Run: pnpm exec vitest run src/renderer/src/composables/horizontalBrowse/nextTrackCurated.spec.ts
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { IDir, ISongInfo } from 'src/types/globals'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { collectCuratedMatches, resolveCuratedDeckSource } from './nextTrackCurated'

vi.mock('@renderer/utils/reportCaughtError', () => ({ reportCaughtError: vi.fn() }))

const song = (name: string, overrides: Partial<ISongInfo> = {}): ISongInfo => ({
  filePath: '/music/' + name + '.mp3',
  fileName: name + '.mp3',
  title: name,
  fileFormat: 'mp3',
  cover: null,
  artist: undefined,
  album: undefined,
  duration: '03:00',
  genre: undefined,
  label: undefined,
  bitrate: undefined,
  container: undefined,
  key: '8A',
  bpm: 128,
  ...overrides
})
const tree: IDir = {
  uuid: 'root',
  type: 'root',
  dirName: 'library',
  children: [
    {
      uuid: 'unreviewed',
      type: 'library',
      dirName: 'FilterLibrary',
      children: [{ uuid: 'incoming', type: 'songList', dirName: 'Incoming' }]
    },
    {
      uuid: 'curated',
      type: 'library',
      dirName: 'CuratedLibrary',
      children: [
        {
          uuid: 'house',
          type: 'dir',
          dirName: 'House',
          children: [{ uuid: 'a', type: 'songList', dirName: 'Warmup' }]
        },
        { uuid: 'b', type: 'songList', dirName: 'Warmup' }
      ]
    }
  ]
}
const input = {
  reference: song('Reference'),
  currentSec: 10,
  playbackRate: 1,
  speedRange: 10
} as const
const invoke = vi.fn()
const active = () => true

beforeEach(() => {
  setActivePinia(createPinia())
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  vi.stubGlobal('localStorage', { getItem: () => null })
  useRuntimeStore().libraryTree = tree
  invoke.mockReset()
})
afterEach(() => vi.unstubAllGlobals())

it('matches nested curated playlists only, deduplicates and preserves the real waveform root', async () => {
  const a = song('A')
  const b = song('B', { bpm: 140 })
  invoke.mockImplementation(async (channel, { songListUUID }) => {
    expect(channel).toBe('playlist:fast-open')
    if (songListUUID === 'a') {
      await Promise.resolve()
      return { hit: true, items: [input.reference, song('missing', { fileMissing: true }), a] }
    }
    return { hit: true, items: [a, b, song('incompatible', { key: '4A' })] }
  })
  const { matches, hasSongs, failed } = await collectCuratedMatches(tree, input, active)
  expect(hasSongs).toBe(true)
  expect(failed).toBe(0)
  expect(invoke.mock.calls.map(([, args]) => args.songListUUID)).toEqual(['a', 'b'])
  expect(matches.map((match) => match.song)).toEqual([
    {
      ...a,
      savedFilterSourceUuid: 'a',
      originalPlaylistPath: 'House / Warmup',
      waveformPreviewListRoot: 'library/CuratedLibrary/House/Warmup'
    },
    {
      ...b,
      savedFilterSourceUuid: 'b',
      originalPlaylistPath: 'Warmup',
      waveformPreviewListRoot: 'library/CuratedLibrary/Warmup'
    }
  ])
  expect(a.savedFilterSourceUuid).toBeUndefined()
})

it('distinguishes an empty collection, partial source failure and a stale request', async () => {
  expect(await collectCuratedMatches({ ...tree, children: [] }, input, active)).toEqual({
    matches: [],
    hasSongs: false,
    failed: 0
  })
  invoke.mockImplementation(async (_channel, payload) => {
    if (payload.songListUUID === 'a') throw new Error('offline')
    return { hit: true, items: [song('B')] }
  })
  const result = await collectCuratedMatches(tree, input, active)
  expect(result.failed).toBe(1)
  expect(result.matches.map(({ song }) => song.title)).toEqual(['B'])
  invoke.mockClear()
  let current = true
  invoke.mockImplementation(async () => {
    current = false
    return { hit: false }
  })
  expect((await collectCuratedMatches(tree, input, () => current)).matches).toEqual([])
  expect(invoke.mock.calls.map(([channel]) => channel)).toEqual(['playlist:fast-open'])
})

it('verifies the chosen file and loads its original playlist in order, including non-matches', async () => {
  const b = song('B')
  invoke
    .mockResolvedValueOnce({ hit: true, items: [] })
    .mockResolvedValueOnce({ hit: true, items: [b] })
  const {
    matches: [match]
  } = await collectCuratedMatches(tree, input, active)
  invoke.mockClear()
  const items = [song('Slower', { bpm: 100 }), { ...b, rating: 5 }, song('Other')]
  invoke.mockResolvedValueOnce(true).mockResolvedValueOnce({ hit: true, items })
  expect(await resolveCuratedDeckSource(match, active)).toEqual({
    song: items[1],
    sourceSongListUUID: 'b',
    sourceSongListData: items
  })
  expect(invoke.mock.calls).toEqual([
    [
      'song-search:validate-target',
      { libraryName: 'CuratedLibrary', songListUUID: 'b', filePath: b.filePath }
    ],
    ['song-search:playlist-fast-load', { songListUUID: 'b' }]
  ])
  invoke.mockClear().mockResolvedValueOnce(false)
  expect(await resolveCuratedDeckSource(match, active)).toBeUndefined()
  expect(invoke).toHaveBeenCalledTimes(1)
  invoke.mockResolvedValueOnce(true).mockResolvedValueOnce({ hit: true, items: [items[0]] })
  expect(await resolveCuratedDeckSource(match, active)).toBeUndefined()
})
