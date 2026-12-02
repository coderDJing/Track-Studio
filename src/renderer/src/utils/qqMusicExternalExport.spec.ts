import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { qqLastView, queueRow } from './qqMusic'
import { runQqMusicTrackAction } from './qqMusicTrackActions'
import { exportStreamingTracksToRekordboxXml } from './neteaseLocalActions'

const ui = vi.hoisted(() => ({
  target: vi.fn(),
  storage: vi.fn(),
  confirm: vi.fn(),
  invoke: vi.fn()
}))
vi.mock('@renderer/components/confirmDialog', () => ({ default: ui.confirm }))
vi.mock('@renderer/components/rekordboxXmlExportDialog', () => ({ default: ui.target }))
vi.mock('@renderer/components/externalLibraryTargetDialog', () => ({ default: ui.target }))
vi.mock('@renderer/components/rekordboxDesktopTargetDialog', () => ({ default: ui.target }))
vi.mock('@renderer/components/rekordboxDesktopStorageDirDialog', () => ({ default: ui.storage }))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))

const tracks = ['A', 'B', 'C'].map((title, index) => ({
  title,
  mid: String(index + 1).padStart(14, '0'),
  seconds: 90,
  artist: 'artist',
  album: '',
  canDownload: true
}))
const songs = tracks.map((track, index) => ({
  ...queueRow('liked', track),
  key: '8A',
  bpm: 128,
  hotCues: [{ slot: 0, sec: index + 1 }],
  memoryCues: [{ sec: index + 10 }]
}))
const run = (action: string) => runQqMusicTrackAction(action, 'liked', 'Liked', songs, songs[0])
const ready = [0, 2].map((index) => ({
  track: tracks[index],
  filePath: 'D:/source/' + tracks[index].title + '.flac'
}))
const target = { target: { mode: 'append', externalId: '42', playlistName: 'test' } }

it('exports a mixed SET selection in playlist order after resolving the pending QQ row', async () => {
  ui.target.mockResolvedValue({ mode: 'move', targetRootDir: 'D:/export' })
  ui.invoke
    .mockResolvedValueOnce({ filePath: 'D:/custody/A.flac' })
    .mockResolvedValueOnce({ ok: true, summary: { mode: 'copy', trackCount: 2 } })
  const pending = {
    ...songs[0],
    filePath: 'qqmusic-pending:liked:00123456789abc',
    setItemId: 'a',
    playlistTrackNumber: 1
  }
  const local = { ...songs[1], filePath: 'D:/music/B.flac', setItemId: 'b', playlistTrackNumber: 2 }
  await exportStreamingTracksToRekordboxXml({ tracks: [local, pending], songListUUID: 'my-set' })
  expect(ui.invoke).toHaveBeenCalledWith(
    'rekordbox-xml-export:run',
    expect.objectContaining({
      sourceLibraryName: 'SetLibrary',
      mode: 'copy',
      source: {
        kind: 'selected-tracks',
        songListUUID: 'my-set',
        tracks: [
          expect.objectContaining({ setItemId: 'a', filePath: 'D:/custody/A.flac' }),
          expect.objectContaining({ setItemId: 'b', filePath: local.filePath })
        ]
      }
    })
  )
})

beforeEach(() => {
  vi.resetAllMocks()
  setActivePinia(createPinia())
  qqLastView.owner = 'original'
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke: ui.invoke } } })
  ui.target.mockResolvedValue(target)
  ui.storage.mockResolvedValue('cancel')
  ui.invoke.mockImplementation(async (channel: string) => {
    if (channel === 'external-library:check-write') return true
    if (channel === 'external-library:probe')
      return ['serato', 'traktor'].map((kind) => ({
        kind,
        available: true,
        sourcePath: 'D:/' + kind
      }))
    if (channel === 'qqmusic:localize')
      return { items: ready, errors: ['B unavailable'], failures: [] }
    if (channel.endsWith(':copy-tracks-to-storage'))
      return {
        ok: true,
        summary: {
          copiedTracks: ready.map(({ track }) => ({ filePath: 'D:/copy/' + track.title + '.flac' }))
        }
      }
    if (channel === 'external-library:import-tracks') return { ok: true, summary: { addedCount: 2 } }
  })
})
afterEach(() => {
  qqLastView.owner = ''
  vi.unstubAllGlobals()
})

it.each([
  'rekordboxDesktop.menuCreatePlaylistFromSelectedTracks',
  'library.writeToSeratoPlaylist',
  'library.writeToTraktorPlaylist'
])('cancels %s at either chooser without requesting any audio', async (action) => {
  ui.target.mockResolvedValueOnce('cancel')
  await run(action)
  expect(ui.storage).not.toHaveBeenCalled()
  await run(action)
  expect(ui.target).toHaveBeenCalledTimes(2)
  expect(ui.storage).toHaveBeenCalledTimes(1)
  expect(ui.invoke.mock.calls.some(([name]) => name === 'qqmusic:localize')).toBe(false)
})

it('checks rekordbox write availability before requesting the selected audio', async () => {
  useRuntimeStore().setting.rekordboxDesktopTrackStorageDir = 'D:/copy'
  await run('rekordboxDesktop.menuCreatePlaylistFromSelectedTracks')
  const channels = ui.invoke.mock.calls.map(([channel]) => channel)
  expect(channels.some((channel) => channel.endsWith(':probe-write'))).toBe(true)
  expect(channels).not.toContain('qqmusic:localize')
})

it.each(['serato', 'traktor'])(
  'pairs every %s destination and cue with its successful source after a middle failure',
  async (kind) => {
    const runtime = useRuntimeStore()
    runtime.setting.seratoTrackStorageDir = runtime.setting.traktorTrackStorageDir = 'D:/copy'
    await run(
      kind === 'serato' ? 'library.writeToSeratoPlaylist' : 'library.writeToTraktorPlaylist'
    )
    const request = ui.invoke.mock.calls.find(
      ([channel]) => channel === 'external-library:import-tracks'
    )?.[1]
    expect(request.targetRootDir).toBe('D:/copy')
    expect(request.tracks.map((row: {filePath:string})=>row.filePath)).toEqual(ready.map(row=>row.filePath))
    expect(request.tracks.map((row: {hotCues:{sec:number}[]})=>row.hotCues[0].sec)).toEqual([1,3])
    expect(request.tracks[1]).toMatchObject({
        title: 'C',
        bpm: 128,
        key: '8A',
        memoryCues: [{ sec: 12 }]
      })
  }
)

it.each(['target', 'partial result'])(
  'stops a write when the QQ account changes at the %s dialog',
  async (stage) => {
    useRuntimeStore().setting.seratoTrackStorageDir = 'D:/copy'
    if (stage === 'target')
      ui.target.mockImplementationOnce(async () => {
        qqLastView.owner = 'changed'
        return target
      })
    else
      ui.confirm.mockImplementationOnce(async () => {
        qqLastView.owner = 'changed'
      })
    await run('library.writeToSeratoPlaylist')
    const channels = ui.invoke.mock.calls.map(([channel]) => channel)
    expect(channels.includes('qqmusic:localize')).toBe(stage === 'partial result')
    expect(channels.some((channel) => channel.endsWith(':copy-tracks-to-storage'))).toBe(false)
    expect(channels).not.toContain('external-library:import-tracks')
  }
)
