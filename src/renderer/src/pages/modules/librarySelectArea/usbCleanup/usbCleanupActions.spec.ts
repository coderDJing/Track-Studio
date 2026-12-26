import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { UsbCleanupItem } from '@shared/pioneerUsbCleanup'
import type { IPioneerPlaylistTreeNode } from 'src/types/globals'
import { createSongBeatGridMapV2FromRekordboxEntries } from '@shared/songBeatGridMapV2'
import { resolveSongCueTimelineDefinition } from '@shared/songCueTimeBasis'
import {
  addCleanupTracks,
  cleanupPlaylistMode,
  cleanupPlaylistOptions,
  copyCleanupTracks
} from './usbCleanupActions'

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  select: vi.fn(),
  cue: vi.fn(),
  append: vi.fn(),
  choose: vi.fn(),
  notify: vi.fn()
}))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
vi.mock('@renderer/components/selectSongListDialog', () => ({ default: mocks.select }))
vi.mock('@renderer/composables/userGuideBridge', () => ({
  notifyFilterLibraryReceivedSongs: mocks.notify
}))
vi.mock('@renderer/utils/setCustody', () => ({ appendExternalSongsToSet: mocks.append }))
vi.mock('@renderer/utils/setCueSelection', () => ({ chooseSetCueRows: mocks.choose }))
vi.mock('@renderer/utils/songCueTransfer', () => ({ copySongCueDefinitionsToTargets: mocks.cue }))
vi.mock('@renderer/utils/libraryUtils', () => ({
  default: { findDirPathByUuid: () => 'library/FilterLibrary/test' }
}))

const drive = { path: 'E:/', usbUuid: 'drive', libraryType: 'deviceLibrary' } as const
const row: UsbCleanupItem = {
  id: '1',
  path: 'Contents/1.mp3',
  kind: 'unassigned',
  trackId: 2,
  libraryType: 'deviceLibrary',
  bytes: 42
}
const orphan: UsbCleanupItem = { id: '2', path: 'Contents/2.mp3', kind: 'orphan', bytes: 21 }
const songs = [
  { filePath: 'E:/Contents/1.mp3', artist: 'A' },
  {
    filePath: 'E:/Contents/2.mp3',
    artist: 'B',
    beatGridMap: createSongBeatGridMapV2FromRekordboxEntries([
      { timeMs: 25, bpm: 120, beatNumber: 1 },
      { timeMs: 525, bpm: 120, beatNumber: 2 }
    ]),
    timeBasisOffsetMs: 25,
    hotCues: [{ slot: 0, sec: 8, isLoop: true, loopEndSec: 12, source: 'rekordbox' }]
  }
]
beforeEach(() => {
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke: mocks.invoke } } })
  mocks.select.mockResolvedValue({ uuid: 'test' })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

it('does not turn mixed, protected or unmatched selections into playlist requests', () => {
  expect(cleanupPlaylistMode([row], drive)).toEqual({
    libraryType: 'deviceLibrary',
    recovery: false
  })
  expect(cleanupPlaylistMode([orphan], drive)).toBeNull()
  expect(cleanupPlaylistMode([row, orphan], drive)).toBeNull()
  expect(cleanupPlaylistMode([{ ...row, issue: 'protected' }], drive)).toBeNull()
  expect(cleanupPlaylistMode([{ ...orphan, analyzePath: 'PIONEER/USBANLZ/1.DAT' }], drive)).toEqual(
    { libraryType: 'deviceLibrary', recovery: true }
  )
})

it('offers only real, writable USB playlists and sends scan ids for a single write', async () => {
  const node: IPioneerPlaylistTreeNode = {
    id: 1,
    name: 'Set',
    isFolder: false,
    parentId: 0,
    order: 1,
    sortOrder: 1
  }
  const choices = cleanupPlaylistOptions([
    { ...node, isAllTracks: true },
    { ...node, isHistory: true },
    { ...node, readOnly: true },
    { ...node, id: 2, name: 'Friday', isFolder: true, children: [node] }
  ])
  expect(choices).toEqual([{ id: 1, name: 'Set', path: 'Friday / Set' }])
  const payload = {
    runId: 'run',
    rootPath: drive.path,
    usbUuid: drive.usbUuid,
    libraryType: drive.libraryType,
    ids: ['1'],
    playlistId: 1,
    playlistName: 'Set'
  }
  mocks.invoke.mockResolvedValueOnce({ ok: true })
  await addCleanupTracks(payload)
  expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith(
    'pioneer-device-library:cleanup-add',
    payload
  )
})

it('maps partial copies by original path before preserving cues and grids', async () => {
  vi.stubGlobal('navigator', { platform: 'Win32' })
  mocks.invoke.mockResolvedValueOnce({ ok: true, result: songs }).mockResolvedValueOnce({
    movedEntries: [{ sourcePath: 'e:\\contents\\2.mp3', targetPath: 'C:/local/2.mp3' }],
    failed: 1
  })
  await expect(copyCleanupTracks(drive, 'run', ['1', '2'], 'FilterLibrary')).rejects.toThrow(
    'usbCleanupMedia.partial'
  )
  expect(mocks.invoke).toHaveBeenNthCalledWith(
    2,
    'moveSongsToDir',
    songs.map((s) => s.filePath),
    'library/FilterLibrary/test',
    { mode: 'copy', returnSummary: true, curatedArtistNames: ['A', 'B'] }
  )
  expect(mocks.cue).toHaveBeenCalledWith([
    { sourceSong: songs[1], targetFilePath: 'C:/local/2.mp3' }
  ])
  expect(mocks.invoke).toHaveBeenNthCalledWith(3, 'mixtape:update-grid-definition', {
    filePath: 'C:/local/2.mp3',
    beatGridMap: songs[1].beatGridMap,
    timeBasisOffsetMs: 25,
    rebuildWaveform: true,
    enqueueAnalysis: false
  })
  const [{ sourceSong }] = mocks.cue.mock.calls[0][0]
  const grid = mocks.invoke.mock.calls[2][1]
  expect(grid.beatGridMap.clips[0].anchorSec).toBe(0.025)
  expect(resolveSongCueTimelineDefinition(sourceSong.hotCues[0], grid.timeBasisOffsetMs)).toEqual({
    sec: 8.025,
    isLoop: true,
    loopEndSec: 12.025
  })
  expect(mocks.notify).toHaveBeenCalledOnce()
})

it.each([0, undefined])(
  'distinguishes an explicit %s offset from an absent offset',
  async (offset) => {
    const song = { ...songs[1], timeBasisOffsetMs: offset }
    mocks.invoke.mockResolvedValueOnce({ ok: true, result: [song] }).mockResolvedValueOnce({
      movedEntries: [{ sourcePath: song.filePath, targetPath: 'C:/local/2.mp3' }],
      failed: 0
    })
    expect(await copyCleanupTracks(drive, 'run', ['2'], 'CuratedLibrary')).toBe(1)
    const grid = mocks.invoke.mock.calls[2][1]
    if (offset === undefined) expect(grid).not.toHaveProperty('timeBasisOffsetMs')
    else expect(grid.timeBasisOffsetMs).toBe(0)
  }
)

it('rechecks the device after SET cue selection and fails closed on a stale drive', async () => {
  mocks.choose.mockResolvedValue(new Set([1]))
  mocks.invoke
    .mockResolvedValueOnce({ ok: true, result: songs })
    .mockResolvedValueOnce({ ok: false, error: 'drive replaced' })
  await expect(copyCleanupTracks(drive, 'run', ['1', '2'], 'SetLibrary')).rejects.toThrow(
    'drive replaced'
  )
  expect(mocks.append).not.toHaveBeenCalled()
  expect(mocks.invoke).toHaveBeenCalledTimes(2)
})

it('leaves files in place when the user cancels', async () => {
  mocks.select.mockResolvedValueOnce('cancel')
  expect(await copyCleanupTracks(drive, 'run', ['1'], 'CuratedLibrary')).toBe(0)
  expect(mocks.invoke).not.toHaveBeenCalled()
})
