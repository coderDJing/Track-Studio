import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { ISongInfo } from 'src/types/globals'
import { RECYCLE_BIN_UUID } from '@shared/recycleBin'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { useSongCartStore } from '@renderer/stores/songCart'
import libraryUtils from '@renderer/utils/libraryUtils'
import type { SongCartDraft } from '@renderer/utils/songCart/songCartOrigin'

vi.mock('@renderer/utils/translate', () => ({
  t: (key: string) => key,
  toLibraryDisplayName: (name: string) => name
}))

const invoke = vi.fn(async (channel: string, payload?: unknown) => {
  if (channel === 'song-cart:load') return { version: 1, items: [], autoRemoveOnDragOut: false }
  if (channel === 'check-paths-exist' && Array.isArray(payload)) {
    return Object.fromEntries(payload.map((p) => [p, true]))
  }
  return true
})

const makeSong = (filePath: string, overrides: Partial<ISongInfo> = {}): ISongInfo => ({
  filePath,
  fileName: filePath.split(/[/\\]/).pop() || filePath,
  fileFormat: 'MP3',
  cover: null,
  title: 'Track',
  artist: 'Artist',
  album: undefined,
  duration: '03:00',
  genre: undefined,
  label: undefined,
  bitrate: undefined,
  container: undefined,
  ...overrides
})

const makeDraft = (filePath: string, overrides: Partial<SongCartDraft> = {}): SongCartDraft => ({
  originKind: 'library',
  sourceListUuid: 'filter-a',
  sourceLibraryName: 'FilterLibrary',
  originLabel: 'Filter / A',
  song: makeSong(filePath),
  ...overrides
})

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  const runtime = useRuntimeStore()
  runtime.platform = 'win32'
  runtime.libraryTree = {
    uuid: 'root',
    type: 'root',
    dirName: 'library',
    order: 1,
    children: [
      {
        uuid: 'filter-root',
        type: 'dir',
        dirName: 'FilterLibrary',
        order: 1,
        children: [
          { uuid: 'filter-a', type: 'songList', dirName: 'A', order: 1 },
          { uuid: 'filter-b', type: 'songList', dirName: 'B', order: 2 }
        ]
      }
    ]
  }
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('useSongCartStore', () => {
  it('deduplicates by file identity, updates origin, and moves to insert index', () => {
    const cart = useSongCartStore()
    cart.addDrafts([makeDraft('D:/Lib/A/1.mp3'), makeDraft('D:/Lib/A/2.mp3')])
    expect(cart.items.map((item) => item.song.filePath)).toEqual([
      'D:/Lib/A/1.mp3',
      'D:/Lib/A/2.mp3'
    ])

    const result = cart.addDrafts(
      [
        makeDraft('d:\\lib\\a\\2.mp3', {
          originKind: 'set',
          sourceListUuid: 'set-1',
          originLabel: 'Set / Friday',
          song: makeSong('d:\\lib\\a\\2.mp3', { setItemId: 'si-1' })
        })
      ],
      0
    )
    expect(result).toEqual({ added: 0, updated: 1 })
    expect(cart.items).toHaveLength(2)
    expect(cart.items[0].originKind).toBe('set')
    expect(cart.items[0].sourceListUuid).toBe('set-1')
  })

  it('tracks moved and recycled files without invalidating cart items', () => {
    vi.spyOn(libraryUtils, 'findDirPathByUuid').mockImplementation((uuid) => {
      if (uuid === 'filter-b') return 'library/FilterLibrary/B'
      if (uuid === 'filter-a') return 'library/FilterLibrary/A'
      return ''
    })
    const cart = useSongCartStore()
    cart.addDrafts([makeDraft('D:/Lib/A/1.mp3')])

    cart.applyPathsMoved({
      entries: [{ from: 'D:/Lib/A/1.mp3', to: 'D:/Lib/B/1.mp3' }],
      targetDirPath: 'library/FilterLibrary/B'
    })
    expect(cart.items[0].song.filePath).toBe('D:/Lib/B/1.mp3')
    expect(cart.items[0].sourceListUuid).toBe('filter-b')
    expect(cart.items[0].originKind).toBe('library')

    cart.applyPathsMoved({
      entries: [{ from: 'D:/Lib/B/1.mp3', to: 'D:/Lib/RecycleBin/1.mp3' }],
      recycled: true
    })
    expect(cart.items[0].song.filePath).toBe('D:/Lib/RecycleBin/1.mp3')
    expect(cart.items[0].originKind).toBe('recycle')
    expect(cart.items[0].sourceListUuid).toBe(RECYCLE_BIN_UUID)
  })

  it('downgrades Set entries to plain file origin when removed from their Set list', () => {
    const cart = useSongCartStore()
    cart.addDrafts([
      makeDraft('D:/Lib/A/1.mp3', {
        originKind: 'set',
        sourceListUuid: 'set-1',
        song: makeSong('D:/Lib/A/1.mp3', { setItemId: 'set-item-9' })
      })
    ])
    cart.handleListEntriesRemoved('set-1', ['set-item-9'])
    expect(cart.items[0].originKind).toBe('file')
    expect(cart.items[0].sourceListUuid).toBe('')
    expect(cart.items[0].song.setItemId).toBeUndefined()
  })
})
