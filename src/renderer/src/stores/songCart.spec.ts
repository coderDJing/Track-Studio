import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { ISongInfo } from 'src/types/globals'
import { RECYCLE_BIN_UUID } from '@shared/recycleBin'
import { setLocale } from '@renderer/i18n'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { useSongCartStore } from '@renderer/stores/songCart'
import libraryUtils from '@renderer/utils/libraryUtils'
import {
  buildSongCartDraft,
  getSongCartOriginDisplay,
  type SongCartDraft
} from '@renderer/utils/songCart/songCartOrigin'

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
  setLocale('zh-CN')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('useSongCartStore', () => {
  it('localizes both newly added SET paths and stored SET snapshots', () => {
    const runtime = useRuntimeStore()
    runtime.libraryTree.children!.push({
      uuid: 'set-root',
      type: 'library',
      dirName: 'SetLibrary',
      children: [{ uuid: 'set-a', type: 'setList', dirName: '电容电台' }]
    })
    const cart = useSongCartStore()
    const draft = buildSongCartDraft(
      makeSong('D:/Lib/track.mp3', { setItemId: 'set-track' }),
      'set-a'
    )
    cart.addDrafts([draft!])

    const [newItem] = cart.items
    expect(newItem.originLabel).toBe('SET 库 / 电容电台')
    const savedItem = { ...newItem, originLabel: 'SetLibrary / 电容电台' }
    expect(getSongCartOriginDisplay(savedItem)).toBe('SET 库 / 电容电台')
    setLocale('en-US')
    expect(getSongCartOriginDisplay(newItem)).toBe('SET Library / 电容电台')
    expect(getSongCartOriginDisplay(savedItem)).toBe('SET Library / 电容电台')
  })

  it.each<{
    originKind: SongCartDraft['originKind']
    savedLabel: string
    chinese: string
    english: string
  }>([
    {
      originKind: 'library',
      savedLabel: 'Filter / CuratedLibrary / A',
      chinese: '筛选库 / CuratedLibrary / A',
      english: 'Filter / CuratedLibrary / A'
    },
    {
      originKind: 'library',
      savedLabel: '精选库 / A',
      chinese: '精选库 / A',
      english: 'Curated / A'
    },
    {
      originKind: 'mixtape',
      savedLabel: 'MixtapeLibrary / A',
      chinese: 'Mixtape 自动录制 / A',
      english: 'Mixtape Auto-Recording / A'
    },
    {
      originKind: 'mixtape',
      savedLabel: 'CuratedLibrary/A',
      chinese: '精选库/A',
      english: 'Curated/A'
    }
  ])(
    'localizes the root of the stored path $savedLabel',
    ({ originKind, savedLabel, chinese, english }) => {
      const item = makeDraft('D:/Lib/track.mp3', { originKind, originLabel: savedLabel })
      expect(getSongCartOriginDisplay(item)).toBe(chinese)
      setLocale('en-US')
      expect(getSongCartOriginDisplay(item)).toBe(english)
    }
  )

  it.each<[SongCartDraft['originKind'], string, string]>([
    ['recording', '录音库', 'Recordings'],
    ['recycle', '回收站', 'Recycle Bin'],
    ['external', '外部曲目', 'External tracks'],
    ['neteaseOnline', '网易云音乐', 'NetEase Cloud Music'],
    ['neteaseDownloaded', '网易云音乐', 'NetEase Cloud Music'],
    ['qq', 'QQ 音乐', 'QQ Music'],
    ['icloud', 'iCloud', 'iCloud'],
    ['file', '本地文件', 'Local File']
  ])('displays the %s source in the current language', (originKind, chinese, english) => {
    const item = makeDraft('D:/Lib/track.mp3', { originKind, originLabel: english })
    expect(getSongCartOriginDisplay(item)).toBe(chinese)
    setLocale('en-US')
    expect(getSongCartOriginDisplay({ ...item, originLabel: chinese })).toBe(english)
  })

  it('localizes the default USB label and preserves named DJ sources', () => {
    const item = makeDraft('D:/Lib/track.mp3', { originKind: 'dj', originLabel: 'Pioneer USB' })
    expect(getSongCartOriginDisplay(item)).toBe('Pioneer U 盘')
    const named = { ...item, song: { ...item.song, externalSourceName: 'Pioneer USB' } }
    expect(getSongCartOriginDisplay(named)).toBe('Pioneer USB')
    expect(getSongCartOriginDisplay({ ...item, originLabel: 'Filter / DJ USB' })).toBe(
      'Filter / DJ USB'
    )
    setLocale('en-US')
    expect(getSongCartOriginDisplay(item)).toBe('Pioneer USB')
  })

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
