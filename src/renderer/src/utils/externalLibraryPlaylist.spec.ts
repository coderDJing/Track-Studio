import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ISongInfo } from 'src/types/globals'

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  confirm: vi.fn(),
  target: vi.fn(),
  chooseRetention: vi.fn(),
  recycle: vi.fn(),
  storage: vi.fn()
}))

vi.mock('@renderer/stores/runtime', () => ({
  useRuntimeStore: () => ({ externalDjLibrary: { selectedKind: '', selectedSourcePath: '' } })
}))
vi.mock('@renderer/utils/translate', () => ({
  t: (key: string, values?: { version?: string }) =>
    values?.version ? `${key} ${values.version}` : key
}))
vi.mock('@renderer/components/confirmDialog', () => ({ default: mocks.confirm }))
vi.mock('@renderer/components/externalLibraryTargetDialog', () => ({ default: mocks.target }))
vi.mock('@renderer/utils/rekordboxTrackStorage', () => ({
  ensureExternalTrackStorageDirConfigured: mocks.storage
}))
vi.mock('./djWriteSourceRetention', () => ({
  chooseSourceRetentionMode: mocks.chooseRetention,
  deleteSourceTracksAfterWrite: mocks.recycle,
  getDjSourceRecycleMessages: (result?: { failed: number }) =>
    result?.failed ? ['rekordboxDesktop.deleteSourceFailedCount'] : []
}))

import { openExternalLibraryPlaylistForSelectedTracks } from './externalLibraryPlaylist'

const track = { filePath: '/audio/Track.mp3', title: 'Track', duration: '3:00' } as ISongInfo
const params = { tracks: [track], localSource: { songListPath: '/audio' } }
const success = {
  ok: true,
  summary: {
    addedCount: 1,
    errorMessage: '',
    recyclableSourcePaths: [track.filePath],
    recyclePlan: {
      libraryDir: '/library',
      files: [
        {
          filePath: track.filePath,
          version: 'source-version',
          destinations: [{ filePath: '/music/imports/Track.mp3', version: 'stored-version' }]
        }
      ]
    }
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('window', {
    electron: { ipcRenderer: { invoke: mocks.invoke }, process: { platform: 'darwin' } }
  })
  mocks.invoke.mockImplementation(async (name: string) => {
    if (name === 'external-library:probe')
      return [{ kind: 'serato', sourcePath: '/music/_Serato_', available: true }]
    if (name === 'external-library:check-write') return true
    if (name === 'external-library:import-tracks') return success
    throw new Error(name)
  })
  mocks.confirm.mockResolvedValue('cancel')
  mocks.storage.mockResolvedValue('/music/imports')
  mocks.chooseRetention.mockResolvedValue('reset')
  mocks.recycle.mockResolvedValue({
    removedPaths: [track.filePath],
    removedSetItemIds: [],
    recycledCount: 1,
    retained: 0,
    failed: 0
  })
  mocks.target.mockResolvedValue({
    target: { mode: 'append', externalId: 'serato:friday', playlistName: 'Friday' }
  })
})
afterEach(() => vi.unstubAllGlobals())

it('stops an Engine PRIME export before choosing a target or preparing audio', async () => {
  const prepareTracks = vi.fn()
  mocks.invoke.mockResolvedValueOnce([
    { kind: 'engineDj', available: false, sourcePath: '', legacyEngineVersion: '1.18.0' }
  ])
  await expect(
    openExternalLibraryPlaylistForSelectedTracks({
      ...params,
      kind: 'engineDj',
      prepareTracks,
      syncMixCues: true
    })
  ).resolves.toBeNull()
  expect(mocks.confirm).toHaveBeenCalledWith(
    expect.objectContaining({
      content: ['library.engineDjDatabaseVersion 1.18.0', 'library.enginePrimeLegacyHint']
    })
  )
  expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith('external-library:probe')
  expect(mocks.target).not.toHaveBeenCalled()
  expect(prepareTracks).not.toHaveBeenCalled()
})

it('uses a single exporter across entry points until the current write finishes', async () => {
  let select!: (value: 'cancel') => void
  mocks.target.mockReturnValueOnce(
    new Promise((resolve) => {
      select = resolve
    })
  )
  const active = openExternalLibraryPlaylistForSelectedTracks(params)
  await expect(
    openExternalLibraryPlaylistForSelectedTracks({ ...params, kind: 'engineDj' })
  ).resolves.toBeNull()
  expect(mocks.target).toHaveBeenCalledTimes(1)
  select('cancel')
  await expect(active).resolves.toBeNull()
  await expect(openExternalLibraryPlaylistForSelectedTracks(params)).resolves.toMatchObject({
    addedToPlaylistCount: 1
  })
  expect(mocks.target).toHaveBeenCalledTimes(2)
})

it('shows probe and preparation failures and unlocks the next attempt', async () => {
  mocks.invoke.mockRejectedValueOnce(new Error('Library unavailable'))
  await expect(openExternalLibraryPlaylistForSelectedTracks(params)).resolves.toBeNull()
  expect(mocks.confirm).toHaveBeenLastCalledWith(
    expect.objectContaining({ content: ['Library unavailable'] })
  )
  const prepareTracks = vi.fn().mockRejectedValue(new Error('Download failed'))
  await expect(
    openExternalLibraryPlaylistForSelectedTracks({ ...params, prepareTracks })
  ).resolves.toBeNull()
  expect(mocks.confirm).toHaveBeenLastCalledWith(
    expect.objectContaining({ content: ['Download failed'] })
  )
  expect(mocks.invoke.mock.calls.some(([name]) => name === 'external-library:import-tracks')).toBe(
    false
  )
})

it('preserves write success when recycling fails or the destination cannot be verified', async () => {
  mocks.recycle.mockRejectedValueOnce(new Error('Recycle unavailable'))
  await expect(openExternalLibraryPlaylistForSelectedTracks(params)).resolves.toMatchObject({
    addedToPlaylistCount: 1,
    removedSourceFilePaths: []
  })
  expect(mocks.confirm).toHaveBeenLastCalledWith(
    expect.objectContaining({
      content: expect.arrayContaining(['rekordboxDesktop.deleteSourceFailedCount'])
    })
  )

  const invoke = mocks.invoke.getMockImplementation()!
  mocks.invoke.mockImplementation((name) =>
    name === 'external-library:import-tracks'
      ? Promise.resolve({ ...success, summary: { ...success.summary, refreshFailed: true } })
      : invoke(name)
  )
  await expect(openExternalLibraryPlaylistForSelectedTracks(params)).resolves.toMatchObject({
    addedToPlaylistCount: 1,
    refreshFailed: true,
    removedSourceFilePaths: []
  })
  expect(mocks.recycle).toHaveBeenCalledTimes(1)
  expect(mocks.confirm).toHaveBeenLastCalledWith(
    expect.objectContaining({
      content: expect.arrayContaining(['library.externalWriteRefreshWarning'])
    })
  )
})
