import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IDir } from 'src/types/globals'

const createLocalStorageStub = () => {
  const store = new Map<string, string>()
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
    clear: () => store.clear()
  }
}

const playlist = (uuid: string, dirName: string): IDir =>
  ({ uuid, dirName, type: 'songList', children: [] }) as IDir

const folder = (uuid: string, dirName: string, children: IDir[]): IDir =>
  ({ uuid, dirName, type: 'dir', children }) as IDir

describe('collectDialogSongLists sort order', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.unstubAllGlobals()
    vi.stubGlobal('localStorage', createLocalStorageStub())
    vi.doMock('@renderer/utils/libraryUtils', () => ({
      default: { findDirPathByUuid: (uuid: string) => `library/${uuid}` }
    }))
  })

  it('walks each folder in display sort order for keyboard navigation', async () => {
    const { collectDialogSongLists } = await import('./selectSongListDialogNav')
    const root: IDir = {
      uuid: 'lib',
      dirName: 'FilterLibrary',
      type: 'library',
      children: [
        folder('f-z', 'Zebra', [playlist('z1', 'Zulu')]),
        playlist('a', 'Alpha'),
        playlist('m', 'Mike')
      ]
    }

    expect(
      collectDialogSongLists(root, 'FilterLibrary', 'nameAsc').map((item) => item.uuid)
    ).toEqual(['a', 'm', 'z1'])
    expect(
      collectDialogSongLists(root, 'FilterLibrary', 'nameDesc').map((item) => item.uuid)
    ).toEqual(['z1', 'm', 'a'])
    expect(collectDialogSongLists(root, 'FilterLibrary').map((item) => item.uuid)).toEqual([
      'z1',
      'a',
      'm'
    ])
  })

  it('keeps recently used in recency order even when all playlists are name-sorted', async () => {
    const { buildVisibleCombinedNavList } = await import('./selectSongListDialogNav')
    const recent = [playlist('m', 'Mike'), playlist('a', 'Alpha')]
    const allSorted = [playlist('a', 'Alpha'), playlist('m', 'Mike'), playlist('z1', 'Zulu')]

    expect(buildVisibleCombinedNavList(recent, allSorted, '').map((item) => item.uuid)).toEqual([
      'm',
      'a',
      'a',
      'm',
      'z1'
    ])
    expect(buildVisibleCombinedNavList(recent, allSorted, '').map((item) => item.area)).toEqual([
      'recent',
      'recent',
      'tree',
      'tree',
      'tree'
    ])
  })
})

it('clears stored recent playlists when their limit is zero', async () => {
  const { persistRecentDialogSelectedSongListUUIDs, loadRecentDialogSelectedSongListUUIDs } =
    await import('./selectSongListDialogNav')
  vi.stubGlobal('localStorage', createLocalStorageStub())
  try {
    persistRecentDialogSelectedSongListUUIDs('SetLibrary', ['one', 'two'])
    expect(loadRecentDialogSelectedSongListUUIDs('SetLibrary', 0)).toEqual([])
    expect(loadRecentDialogSelectedSongListUUIDs('SetLibrary', 10)).toEqual([])
  } finally {
    vi.unstubAllGlobals()
  }
})

it('leaves IME navigation and confirmation to the input method', async () => {
  const { handlePlaylistSearchKey } = await import('./selectSongListDialogNav')
  const move = vi.fn()
  const accept = vi.fn()
  const cancel = vi.fn()
  for (const key of ['Enter', 'ArrowDown', 'ArrowUp', 'Escape']) {
    for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
      const preventDefault = vi.fn()
      const event = {
        key,
        isComposing: false,
        keyCode: 0,
        repeat: false,
        ...ime,
        preventDefault,
        stopPropagation: vi.fn()
      }
      handlePlaylistSearchKey(event, move, accept, cancel)
      expect(preventDefault).not.toHaveBeenCalled()
      expect(event.stopPropagation).toHaveBeenCalledOnce()
    }
  }
  expect(move).not.toHaveBeenCalled()
  expect(accept).not.toHaveBeenCalled()
  expect(cancel).not.toHaveBeenCalled()
})

it('clears non-empty search on Escape before cancelling the dialog', async () => {
  const { handlePlaylistSearchKey } = await import('./selectSongListDialogNav')
  const move = vi.fn()
  const accept = vi.fn()
  const cancel = vi.fn()
  let query = 'house'
  const clearIfNonEmpty = vi.fn(() => {
    if (!query) return false
    query = ''
    return true
  })
  const makeEsc = () => ({
    key: 'Escape',
    isComposing: false,
    keyCode: 27,
    repeat: false,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn()
  })

  handlePlaylistSearchKey(makeEsc(), move, accept, cancel, clearIfNonEmpty)
  expect(query).toBe('')
  expect(cancel).not.toHaveBeenCalled()

  handlePlaylistSearchKey(makeEsc(), move, accept, cancel, clearIfNonEmpty)
  expect(cancel).toHaveBeenCalledOnce()
})

it('returns an empty list when stored recent playlists JSON is malformed', async () => {
  const { loadRecentDialogSelectedSongListUUIDs } = await import('./selectSongListDialogNav')
  const storage = createLocalStorageStub()
  storage.setItem('recentDialogSelectedSongListUUIDFilterLibrary', '{bad json')
  vi.stubGlobal('localStorage', storage)
  try {
    expect(loadRecentDialogSelectedSongListUUIDs('FilterLibrary', 10)).toEqual([])
  } finally {
    vi.unstubAllGlobals()
  }
})
