// pnpm exec vitest run src/renderer/src/pages/modules/librarySelectArea/usbCompatibility/media
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { IDir, ISongInfo } from 'src/types/globals'
import type { ResolvedTrack } from '@shared/usbCompatibilityCatalog'
import { importToSets, type ImportRequest } from './copyToSets'

const mocks = vi.hoisted(() => ({
  append: vi.fn(),
  load: vi.fn(),
  save: vi.fn(),
  invoke: vi.fn(),
  root: { uuid: 'root', type: 'library', dirName: 'SetLibrary', children: [] } as IDir
}))
vi.mock('@renderer/stores/runtime', () => ({
  useRuntimeStore: () => ({
    isProgressing: false,
    setting: { platform: 'win32' },
    libraryTree: { children: [mocks.root] }
  })
}))
vi.mock('@renderer/components/libraryItem/libraryContextMenuHelpers', () => ({
  loadSetPlaylistSongs: mocks.load
}))
vi.mock('@renderer/components/libraryItem/setPackageTransfer', () => ({
  removeChildNode: (parent: IDir, uuid: string) => {
    parent.children = parent.children?.filter((node) => node.uuid !== uuid)
  },
  resolveUniqueChildName: (_: IDir[], name: string) => name
}))
vi.mock('@renderer/utils/libraryUtils', () => {
  function search(uuid: string, node = mocks.root): IDir | undefined {
    if (node.uuid === uuid) return node
    for (const child of node.children || []) {
      const found = search(uuid, child)
      if (found) return found
    }
  }
  return {
    default: { getLibraryTreeByUUID: search, diffLibraryTreeExecuteFileOperation: mocks.save }
  }
})
vi.mock('@renderer/utils/setCustody', () => ({ appendExternalSongsToSet: mocks.append }))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
const song = {
  filePath: 'X:/Contents/house.aiff',
  hotCues: [{ slot: 2, sec: 16 }],
  bpm: 130,
  timeBasisOffsetMs: 12
} as ISongInfo
const row: ResolvedTrack = { deviceLibrary: song, bytes: 120, id: 'a', comparison: 'single' }
function request(): ImportRequest {
  return {
    runId: 'run',
    rootPath: 'X:/',
    mode: 'structure',
    name: 'Review',
    groups: [{ title: 'CON', folders: ['.mix'], sources: [{ id: 'a', library: 'deviceLibrary' }] }],
    selection: new Map([['a', row]]),
    destinations: []
  }
}
beforeEach(() => {
  mocks.root.children = []
  mocks.invoke.mockResolvedValue({ ok: true, result: [row] })
  mocks.append.mockResolvedValue([{ id: 'new' }])
  mocks.load.mockResolvedValue([])
  mocks.save.mockResolvedValue(true)
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke: mocks.invoke } } })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})
it('rechecks the selected row and preserves all source analysis on the copy', async () => {
  const progress = vi.fn()
  await importToSets(request(), progress)
  expect(mocks.invoke).toHaveBeenCalledWith('pioneer-device-library:compatibility-resolve', {
    runId: 'run',
    ids: ['a']
  })
  expect(mocks.root.children?.[0]).toMatchObject({
    dirName: 'Review',
    children: [{ dirName: '_.mix', children: [{ dirName: '_CON', type: 'setList' }] }]
  })
  expect(mocks.append).toHaveBeenCalledWith(
    { playlistUuid: expect.any(String), items: [{ song, originPathSnapshot: 'X:/' }] },
    true
  )
  expect(progress).toHaveBeenCalledWith(1)
})
it('does not create or append when Cue positions changed after preview', async () => {
  mocks.invoke.mockResolvedValue({
    ok: true,
    result: [{ ...row, deviceLibrary: { ...song, hotCues: [] } }]
  })
  await expect(importToSets(request(), vi.fn())).rejects.toThrow('stale')
  expect(mocks.save).not.toHaveBeenCalled()
  expect(mocks.append).not.toHaveBeenCalled()
})
it('a failed copy removes only newly created empty leaves', async () => {
  const job = request()
  job.groups.push({ ...job.groups[0], title: 'Second' })
  mocks.append
    .mockResolvedValueOnce([{ id: 'first' }])
    .mockRejectedValueOnce(new Error('USB removed'))
  await expect(importToSets(job, vi.fn())).rejects.toThrow('USB removed')
  expect(mocks.root.children?.[0].children?.[0].children?.map((node) => node.dirName)).toEqual([
    '_CON'
  ])
  expect(mocks.invoke).toHaveBeenCalledTimes(2)
})
it('never removes an existing destination if its copy fails', async () => {
  mocks.root.children = [{ uuid: 'saved', type: 'setList', dirName: 'Old' }]
  const job = { ...request(), mode: 'existing' as const, destinations: ['saved'] }
  mocks.append.mockRejectedValueOnce(new Error('offline'))
  await expect(importToSets(job, vi.fn())).rejects.toThrow('offline')
  expect(mocks.root.children[0].uuid).toBe('saved')
  expect(mocks.save).not.toHaveBeenCalled()
})
