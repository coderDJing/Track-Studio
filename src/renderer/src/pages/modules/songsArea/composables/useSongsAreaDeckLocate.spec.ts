// Run: pnpm exec vitest run src/renderer/src/pages/modules/songsArea/composables/useSongsAreaDeckLocate.spec.ts
import { createPinia, setActivePinia } from 'pinia'
import { effectScope, nextTick, ref, shallowRef } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useRuntimeStore } from '@renderer/stores/runtime'
import type { ISongInfo, ISongsAreaColumn } from 'src/types/globals'
import { useGlobalSearchFocus } from './useGlobalSearchFocus'
import { useSongsAreaDeckLocate } from './useSongsAreaDeckLocate'
import { useAutoScrollToCurrent } from './useAutoScrollToCurrent'
import { useDragSongs } from './useDragSongs'
import { useHorizontalBrowseDeckDrop } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDeckDrop'
import { useHorizontalBrowseDeckSourceState } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDeckSourceState'
import { createSongRowPlaybackLookup } from '@renderer/utils/songRowPlaybackIdentity'
import { focusSongFromGlobalSearch } from '@renderer/utils/focusSongFromGlobalSearch'
import emitter from '@renderer/utils/mitt'

const lifecycle = vi.hoisted(() => ({ cleanups: [] as Array<() => void> }))
vi.mock('vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue')>()),
  onUnmounted: (cleanup: () => void) => lifecycle.cleanups.push(cleanup)
}))

const scopes: ReturnType<typeof effectScope>[] = []
const song = (filePath: string, setItemId?: string) => ({ filePath, setItemId }) as ISongInfo
const setup = (songs: ISongInfo[], pane: 'left' | 'right' = 'left') => {
  const runtime = useRuntimeStore()
  runtime.mainWindowBrowseMode = 'horizontal'
  runtime.platform = 'win32'
  runtime.songsAreaPanels.splitEnabled = true
  const state = runtime.songsAreaPanels.panes[pane]
  state.songListUUID = pane
  state.songInfoArr = [...songs]
  const original = shallowRef(songs)
  const view = ref('list')
  const columns = ref<ISongsAreaColumn[]>([])
  const scroll = vi.fn()
  const play = vi.fn()
  const flash = vi.fn()
  const apply = vi.fn(() => {
    state.songInfoArr = [...original.value]
  })
  const getRowKey = (item: ISongInfo) => item.setItemId || item.filePath
  const scope = effectScope()
  scopes.push(scope)
  const locate = scope.run(() => {
    const { focusSong } = useGlobalSearchFocus({
      runtime,
      pane,
      songsAreaState: state,
      originalSongInfoArr: original,
      columnData: columns,
      applyFiltersAndSorting: apply,
      getRowKey,
      scrollToIndex: scroll,
      songDblClick: play,
      onFocusHit: flash
    })
    return useSongsAreaDeckLocate({
      runtime,
      songsAreaState: state,
      originalSongInfoArr: original,
      viewState: view,
      getRowKey,
      focusSong
    })
  })!
  return { runtime, state, original, view, columns, scroll, play, flash, apply, ...locate }
}

const settle = async () => {
  await nextTick()
  await Promise.resolve()
  await nextTick()
}

beforeEach(() => setActivePinia(createPinia()))
afterEach(() => {
  lifecycle.cleanups.splice(0).forEach((cleanup) => cleanup())
  scopes.splice(0).forEach((scope) => scope.stop())
})

describe('dual-deck song location', () => {
  it('locates either loaded deck while paused without starting playback or changing libraries', async () => {
    const top = song('top.mp3')
    const bottom = song('bottom.mp3')
    const ctx = setup([song('other.mp3'), top, bottom])
    ctx.runtime.horizontalBrowseDecks.topSong = top
    ctx.runtime.horizontalBrowseDecks.bottomSong = bottom
    expect(ctx.deckLocateTargets.value.map((target) => target.deck)).toEqual(['top', 'bottom'])
    ctx.locateDeckSong('bottom')
    await settle()
    expect(ctx.scroll).toHaveBeenLastCalledWith(2)
    expect(ctx.flash).toHaveBeenLastCalledWith('bottom.mp3')
    expect(ctx.state.selectedSongFilePath).toEqual(['bottom.mp3'])
    ctx.locateDeckSong('top')
    await settle()
    expect(ctx.scroll).toHaveBeenLastCalledWith(1)
    expect(ctx.play).not.toHaveBeenCalled()
    expect(ctx.runtime.libraryAreaSelected).toBe('FilterLibrary')
    expect(ctx.runtime.horizontalBrowseDecks.topSong?.filePath).toBe('top.mp3')
  })

  it('clears search, key and column filters only when they hide the requested row', async () => {
    const target = song('target.mp3')
    const ctx = setup([target])
    ctx.runtime.horizontalBrowseDecks.topSong = target
    ctx.state.searchQuery = 'hidden'
    ctx.state.compatibleKeyOnly = true
    ctx.columns.value = [
      { key: 'title', filterActive: true, filterValue: 'hidden' } as ISongsAreaColumn
    ]
    ctx.state.songInfoArr = []
    expect(ctx.deckLocateTargets.value).toHaveLength(1)
    ctx.locateDeckSong('top')
    await settle()
    expect(ctx.state.searchQuery).toBe('')
    expect(ctx.state.compatibleKeyOnly).toBe(false)
    expect(ctx.columns.value[0].filterActive).toBe(false)
    expect(ctx.state.selectedSongFilePath).toEqual(['target.mp3'])
    expect(ctx.scroll).toHaveBeenLastCalledWith(0)
    expect(ctx.flash).toHaveBeenCalledOnce()
  })

  it('preserves active filters when the target is already visible', async () => {
    const target = song('target.mp3')
    const ctx = setup([target])
    ctx.runtime.horizontalBrowseDecks.topSong = target
    ctx.state.searchQuery = 'target'
    ctx.state.compatibleKeyOnly = true
    ctx.locateDeckSong('top')
    await settle()
    expect(ctx.state.searchQuery).toBe('target')
    expect(ctx.state.compatibleKeyOnly).toBe(true)
    expect(ctx.apply).not.toHaveBeenCalled()
  })

  it('locates a filtered SET preview entry by row ID in its originating pane without playing', async () => {
    const rows = [
      song('repeat.mp3', 'first'),
      song('other.mp3', 'other'),
      song('repeat.mp3', 'second')
    ]
    const left = setup(rows)
    const right = setup(rows, 'right')
    left.state.songListUUID = right.state.songListUUID = 'set'
    right.state.searchQuery = 'filtered'
    right.state.songInfoArr = [rows[0]]
    emitter.emit('songsArea/focus-song', {
      pane: 'right',
      songListUUID: 'set',
      rowKey: 'second',
      flash: true,
      waitForListStabilize: false
    })
    await settle()
    expect(right.state.selectedSongFilePath).toEqual(['second'])
    expect(right.scroll).toHaveBeenCalledWith(2)
    expect(right.flash).toHaveBeenCalledWith('second')
    expect(right.apply).toHaveBeenCalledOnce()
    expect(right.play).not.toHaveBeenCalled()
    expect(left.scroll).not.toHaveBeenCalled()
  })

  it('finds the exact SET entry even when another occurrence of that file is visible', async () => {
    const first = song('repeat.mp3', 'entry-1')
    const loaded = song('repeat.mp3', 'entry-2')
    const ctx = setup([first, song('other.mp3', 'other'), loaded])
    ctx.runtime.horizontalBrowseDecks.bottomSong = loaded
    ctx.state.songInfoArr = [first]
    ctx.state.searchQuery = 'filtered'
    ctx.locateDeckSong('bottom')
    await settle()
    expect(ctx.state.selectedSongFilePath).toEqual(['entry-2'])
    expect(ctx.scroll).toHaveBeenLastCalledWith(2)
    expect(ctx.flash).toHaveBeenLastCalledWith('entry-2')
  })

  it('independently locates a Filter playlist and an exact SET entry in the other pane', async () => {
    const top = song('top.mp3')
    const bottom = song('bottom.mp3', 'set-entry-2')
    const left = setup([song('filter-other.mp3'), top])
    const right = setup(
      [song('bottom.mp3', 'set-entry-1'), song('set-other.mp3', 'other'), bottom],
      'right'
    )
    left.runtime.horizontalBrowseDecks.topSong = top
    left.runtime.horizontalBrowseDecks.bottomSong = bottom
    left.state.selectedSongFilePath = ['top.mp3']
    expect(left.deckLocateTargets.value.map((target) => target.deck)).toEqual(['top'])
    expect(right.deckLocateTargets.value.map((target) => target.deck)).toEqual(['bottom'])
    right.locateDeckSong('bottom')
    await settle()
    expect(right.scroll).toHaveBeenCalledWith(2)
    expect(right.state.selectedSongFilePath).toEqual(['set-entry-2'])
    expect(left.scroll).not.toHaveBeenCalled()
    expect(left.state.selectedSongFilePath).toEqual(['top.mp3'])
    left.runtime.libraryAreaSelected = 'SetLibrary'
    left.locateDeckSong('top')
    await settle()
    expect(left.scroll).toHaveBeenCalledWith(1)
    expect(right.state.selectedSongFilePath).toEqual(['set-entry-2'])
    expect(left.runtime.libraryAreaSelected).toBe('SetLibrary')
  })

  it('hides targets when ejected, loading, or outside dual-deck mode', () => {
    const target = song('target.mp3')
    const ctx = setup([target])
    ctx.runtime.horizontalBrowseDecks.topSong = target
    for (const mode of ['browser', 'edit'] as const) {
      ctx.runtime.mainWindowBrowseMode = mode
      expect(ctx.deckLocateTargets.value).toEqual([])
    }
    ctx.runtime.mainWindowBrowseMode = 'horizontal'
    ctx.view.value = 'loading'
    expect(ctx.deckLocateTargets.value).toEqual([])
    ctx.view.value = 'list'
    expect(ctx.deckLocateTargets.value).toHaveLength(1)
    ctx.runtime.horizontalBrowseDecks.topSong = null
    expect(ctx.deckLocateTargets.value).toEqual([])
    ctx.locateDeckSong('top')
    expect(ctx.scroll).not.toHaveBeenCalled()
  })

  it('matches Windows file paths across slash and case differences', async () => {
    const target = song('D:/Music/Track.mp3')
    const ctx = setup([target])
    ctx.runtime.horizontalBrowseDecks.topSong = song('d:\\music\\TRACK.mp3')
    ctx.locateDeckSong('top')
    await settle()
    expect(ctx.state.selectedSongFilePath).toEqual(['D:/Music/Track.mp3'])
    expect(ctx.scroll).toHaveBeenCalledWith(0)
  })

  it('locates a filtered QQ row by song MID after the deck obtained its local file', async () => {
    const origin = { id: 'liked', mid: '00123456789abc', title: 'Song', canDownload: true }
    const row = { ...song('qqmusic-track:liked/00123456789abc'), qqMusicOrigin: origin }
    const ctx = setup([row])
    ctx.runtime.horizontalBrowseDecks.bottomSong = { ...row, filePath: 'D:/cache/track.flac' }
    ctx.state.searchQuery = 'hidden'
    ctx.state.songInfoArr = []
    ctx.locateDeckSong('bottom')
    await settle()
    expect(ctx.state.searchQuery).toBe('')
    expect(ctx.state.selectedSongFilePath).toEqual([row.filePath])
    expect(ctx.play).not.toHaveBeenCalled()
  })

  it('highlights the exact dragged SET occurrence after toggling compatibleKeyOnly off', async () => {
    const first = { ...song('E:/Set/Paranoid.mp3', 'entry-1'), key: '8A' }
    const unrelated = { ...song('E:/Set/Unrelated.mp3', 'entry-mid'), key: '2B' }
    const second = { ...song('E:/Set/Paranoid.mp3', 'entry-2'), key: '8A' }
    const ctx = setup([first, unrelated, second], 'left')
    ctx.state.songListUUID = 'set-list'
    // Simulate a leftover inactive single-pane snapshot with the same playlist UUID.
    ctx.runtime.songsAreaPanels.panes.single.songListUUID = 'set-list'
    ctx.runtime.songsAreaPanels.panes.single.songInfoArr = [first]
    ctx.runtime.songsAreaPanels.activePane = 'left'

    // 1. Enable compatibleKeyOnly
    ctx.state.compatibleKeyOnly = true
    ctx.state.songInfoArr = [first, second]

    // 2. Drag the 2nd occurrence into the bottom deck
    const drag = useDragSongs({ songsAreaState: ctx.state })
    ctx.state.selectedSongFilePath = ['entry-2']
    drag.startDragSongs(second, 'SetLibrary', 'set-list', {
      songFilePaths: [second.filePath]
    })
    const { resolveSongsAreaStateBySongListUUID, resolveSongListSnapshot } =
      useHorizontalBrowseDeckSourceState()
    const dropEvent = {
      dataTransfer: { types: ['application/x-song-drag'] }
    } as unknown as DragEvent
    useHorizontalBrowseDeckDrop({
      resolveSongsAreaStateBySongListUUID,
      resolveSongListSnapshot,
      assignSongToDeck: async (deck, loadedSong) => {
        if (deck === 'bottom') {
          ctx.runtime.horizontalBrowseDecks.bottomSong = { ...loadedSong }
        }
      }
    }).handleRegionDrop(6, dropEvent)
    expect(ctx.runtime.horizontalBrowseDecks.bottomSong?.setItemId).toBe('entry-2')

    // 3. Turn off compatibleKeyOnly (restores full list & clears selection)
    ctx.state.compatibleKeyOnly = false
    ctx.state.songInfoArr = [first, unrelated, second]
    ctx.state.selectedSongFilePath = []

    // 4. Click locate bottom deck
    ctx.locateDeckSong('bottom')
    await settle()
    expect(ctx.state.selectedSongFilePath).toEqual(['entry-2'])
    expect(ctx.scroll).toHaveBeenLastCalledWith(2)
    expect(ctx.flash).toHaveBeenLastCalledWith('entry-2')
  })

  it('loads and locates the grabbed row rather than the first selected row on multi-select drag to bottom deck', async () => {
    const master = { ...song('E:/Music/Master.mp3'), key: '8A' }
    const otherCompatible = { ...song('E:/Music/CompatibleA.mp3'), key: '8A' }
    const incompatible = { ...song('E:/Music/Incompatible.mp3'), key: '3B' }
    const grabbed = { ...song('E:/Music/CompatibleB.mp3'), key: '9A' }
    const ctx = setup([master, otherCompatible, incompatible, grabbed], 'left')
    ctx.state.songListUUID = 'filter-list'

    // 1. Enable compatibleKeyOnly and multi-select two compatible rows
    ctx.state.compatibleKeyOnly = true
    ctx.state.songInfoArr = [master, otherCompatible, grabbed]
    ctx.state.selectedSongFilePath = [otherCompatible.filePath, grabbed.filePath]

    // 2. Drag the 2nd selected row (grabbed) into the bottom deck
    const drag = useDragSongs({ songsAreaState: ctx.state })
    drag.startDragSongs(grabbed, 'FilterLibrary', 'filter-list', {
      songFilePaths: [otherCompatible.filePath, grabbed.filePath]
    })
    const { resolveSongsAreaStateBySongListUUID, resolveSongListSnapshot } =
      useHorizontalBrowseDeckSourceState()
    const dropEvent = {
      dataTransfer: { types: ['application/x-song-drag'] }
    } as unknown as DragEvent
    useHorizontalBrowseDeckDrop({
      resolveSongsAreaStateBySongListUUID,
      resolveSongListSnapshot,
      assignSongToDeck: async (deck, loadedSong) => {
        if (deck === 'bottom') {
          ctx.runtime.horizontalBrowseDecks.bottomSong = { ...loadedSong }
        }
      }
    }).handleRegionDrop(6, dropEvent)
    expect(ctx.runtime.horizontalBrowseDecks.bottomSong?.filePath).toBe(grabbed.filePath)

    // 3. Turn off compatibleKeyOnly
    ctx.state.compatibleKeyOnly = false
    ctx.state.songInfoArr = [master, otherCompatible, incompatible, grabbed]
    ctx.state.selectedSongFilePath = []

    // 4. Click locate bottom deck
    ctx.locateDeckSong('bottom')
    await settle()
    expect(ctx.state.selectedSongFilePath).toEqual([grabbed.filePath])
    expect(ctx.scroll).toHaveBeenLastCalledWith(3)
    expect(ctx.flash).toHaveBeenLastCalledWith(grabbed.filePath)
  })

  it('locates and highlights a Netease stream or pending SET row after bottom deck hydrates local store path', async () => {
    const streamRow = {
      ...song('frkb-preview://song/998877'),
      neteaseSongId: '998877'
    }
    const ctx = setup([song('frkb-preview://song/111111'), streamRow])
    ctx.runtime.horizontalBrowseDecks.bottomSong = {
      ...streamRow,
      filePath: 'E:/FRKB_database/.store/998877.mp3',
      neteaseLocalPath: 'E:/FRKB_database/.store/998877.mp3'
    }
    const lookup = createSongRowPlaybackLookup(ctx.original.value, (item) => item.filePath)
    expect(lookup(ctx.runtime.horizontalBrowseDecks.bottomSong)).toEqual([streamRow.filePath])

    ctx.locateDeckSong('bottom')
    await settle()
    expect(ctx.state.selectedSongFilePath).toEqual([streamRow.filePath])
    expect(ctx.scroll).toHaveBeenLastCalledWith(1)
    expect(ctx.flash).toHaveBeenLastCalledWith(streamRow.filePath)
  })

  it('computes OverlayScrollbars v2 header offset, ignores hidden mainPlayerShell, and cancels pending scroll-to-top', async () => {
    class FakeHTMLElement {
      classList = { contains: () => false }
    }
    const prevHTMLElement = globalThis.HTMLElement
    const prevDocument = globalThis.document
    const prevWindow = globalThis.window
    vi.stubGlobal('HTMLElement', FakeHTMLElement)
    const runtime = useRuntimeStore()
    runtime.mainWindowBrowseMode = 'horizontal'
    const state = runtime.songsAreaPanels.panes.single
    state.songListUUID = 'list-os2'
    state.songInfoArr = Array.from({ length: 40 }, (_, i) => song(`E:/Music/${i}.mp3`))

    let scrollTop = 0
    const scrollTo = vi.fn(({ top }: { top: number }) => {
      scrollTop = top
    })
    const headerEl = Object.assign(new FakeHTMLElement(), {
      offsetHeight: 30,
      getBoundingClientRect: () => ({ top: 100, bottom: 130, height: 30, width: 600 })
    })
    let hostEl: FakeHTMLElement
    const viewportEl = Object.assign(new FakeHTMLElement(), {
      clientHeight: 240,
      scrollHeight: 1230,
      clientWidth: 600,
      scrollWidth: 600,
      scrollLeft: 0,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      scrollTo,
      closest: (selector: string) =>
        selector.includes('[data-overlayscrollbars]') ? hostEl : null,
      matches: (selector: string) => selector.includes('[data-overlayscrollbars-viewport]'),
      querySelector: (selector: string) => (selector === '.songListHeader' ? headerEl : null),
      getBoundingClientRect: () => ({ top: 100, bottom: 340, height: 240, width: 600 })
    })
    Object.defineProperty(viewportEl, 'scrollTop', {
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = value
      }
    })
    hostEl = Object.assign(new FakeHTMLElement(), {
      clientHeight: 240,
      scrollHeight: 240,
      clientWidth: 600,
      scrollWidth: 600,
      closest: () => null,
      matches: (selector: string) => selector.includes('[data-overlayscrollbars]'),
      querySelector: (selector: string) => {
        if (selector === '.songListHeader') return headerEl
        if (selector.includes('[data-overlayscrollbars-viewport]')) return viewportEl
        return null
      }
    })
    const hiddenPlayerEl = Object.assign(new FakeHTMLElement(), {
      closest: (selector: string) =>
        selector === '.mainPlayerShell:not(.mainPlayerShell--visible)' ? {} : null,
      getBoundingClientRect: () => ({ top: 278, bottom: 340, height: 62, width: 600 })
    })
    vi.stubGlobal('document', {
      querySelectorAll: (selector: string) => {
        if (selector === '.songListHeader') return [headerEl]
        if (selector === '.playerControls') return [hiddenPlayerEl]
        return []
      }
    })
    vi.stubGlobal('window', {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      getComputedStyle: () => ({
        display: 'block',
        visibility: 'visible',
        pointerEvents: 'auto',
        opacity: '1'
      })
    })
    const scope = effectScope()
    try {
      let pendingTopCancelled = false
      const onScrollApplied = vi.fn()
      const scroller = scope.run(() =>
        useAutoScrollToCurrent({
          runtime,
          songsAreaState: state,
          songsAreaRef: {
            value: {
              osInstance: () =>
                ({
                  elements: () => ({ host: hostEl, viewport: viewportEl })
                }) as never
            }
          },
          onBeforeScroll: () => {
            pendingTopCancelled = true
          },
          onScrollApplied
        })
      )!
      scroller.scrollToIndex(20, 'auto')
      await nextTick()
      expect(pendingTopCancelled).toBe(true)
      expect(onScrollApplied).toHaveBeenCalled()
      // headerOffset = 30, index 20 -> rowTop = 630, rowCenter = 645
      // topVisibilityInset = 32, bottomInset = 0 (hidden player ignored!), safeHeight = 208
      // targetTop = 645 - 32 - 104 = 509
      expect(scrollTo).toHaveBeenCalledWith({ top: 509, behavior: 'auto' })
      expect(scrollTop).toBe(509)
    } finally {
      scope.stop()
      vi.stubGlobal('HTMLElement', prevHTMLElement)
      vi.stubGlobal('document', prevDocument)
      vi.stubGlobal('window', prevWindow)
    }
  })
})

describe('global song search actions', () => {
  it('plays once in the originating pane when both panes show the same song', async () => {
    const left = setup([song('A.mp3')])
    const right = setup([song('A.mp3')], 'right')
    left.state.songListUUID = right.state.songListUUID = 'shared'
    left.runtime.setSongsAreaActivePane('left')
    await focusSongFromGlobalSearch(
      left.runtime,
      'right',
      {
        songListUUID: 'shared',
        filePath: 'A.mp3',
        libraryName: 'FilterLibrary'
      },
      true
    )
    await settle()
    expect(right.play).toHaveBeenCalledOnce()
    expect(left.play).not.toHaveBeenCalled()
    expect(left.scroll).not.toHaveBeenCalled()
  })

  it('drops a pending global search request when the user changes playlists', async () => {
    vi.useFakeTimers()
    try {
      const ctx = setup([])
      await focusSongFromGlobalSearch(
        ctx.runtime,
        'left',
        {
          songListUUID: 'search-target',
          filePath: 'A.mp3',
          libraryName: 'FilterLibrary'
        },
        true
      )
      ctx.state.songListUUID = 'manually-selected'
      ctx.state.songInfoArr = [song('B.mp3')]
      await vi.advanceTimersByTimeAsync(120)
      ctx.state.songListUUID = 'search-target'
      ctx.state.songInfoArr = [song('A.mp3')]
      await vi.advanceTimersByTimeAsync(120)
      expect(ctx.play).not.toHaveBeenCalled()
      expect(ctx.scroll).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('waits for the song to load and respects the next manual selection', async () => {
    vi.useFakeTimers()
    try {
      const ctx = setup([])
      await focusSongFromGlobalSearch(
        ctx.runtime,
        'left',
        {
          songListUUID: 'new',
          filePath: 'A.mp3',
          libraryName: 'FilterLibrary'
        },
        false
      )
      await vi.advanceTimersByTimeAsync(240)
      expect(ctx.scroll).not.toHaveBeenCalled()
      ctx.state.songInfoArr = [song('A.mp3'), song('B.mp3')]
      await vi.advanceTimersByTimeAsync(120)
      expect(ctx.state.selectedSongFilePath).toEqual(['A.mp3'])
      ctx.state.selectedSongFilePath = ['B.mp3']
      await vi.advanceTimersByTimeAsync(1800)
      expect(ctx.state.selectedSongFilePath).toEqual(['B.mp3'])
      expect(ctx.scroll).toHaveBeenCalledOnce()
      expect(ctx.flash).toHaveBeenCalledExactlyOnceWith('A.mp3')
    } finally {
      vi.useRealTimers()
    }
  })
})
