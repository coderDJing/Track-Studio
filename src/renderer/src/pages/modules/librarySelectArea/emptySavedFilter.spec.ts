// Run: pnpm exec vitest run src/renderer/src/pages/modules/librarySelectArea/emptySavedFilter.spec.ts
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ISongInfo } from 'src/types/globals'
import confirm from '@renderer/components/confirmDialog'
import { useRuntimeStore } from '@renderer/stores/runtime'
import {
  useSavedSongFiltersStore,
  type SavedFilterLibrary
} from '@renderer/stores/savedSongFilters'
import emitter from '@renderer/utils/mitt'
import { t } from '@renderer/utils/translate'
import {
  buildSavedFilterContextMenuArr,
  runLocalSavedFilterMenuAction
} from './savedFilterContextMenu'

vi.mock('@renderer/components/confirmDialog', () => ({ default: vi.fn() }))

const invoke = vi.fn()
const dialog = vi.mocked(confirm)
const removed = vi.fn()
const changed = vi.fn()
const setChanged = vi.fn()
const matching = (id: string) => ({ filePath: '/music/' + id + '.wav', title: 'Sunrise' })
const other = { filePath: '/music/other.wav', title: 'Midnight' }
const mutations = () =>
  invoke.mock.calls.filter(([channel]) =>
    ['delSongsAwaitable', 'setList:remove-items', 'mixtape:remove'].includes(channel)
  )

function setup(sourceLibrary: SavedFilterLibrary = 'FilterLibrary') {
  const runtime = useRuntimeStore()
  const saved = useSavedSongFiltersStore()
  const type =
    sourceLibrary === 'SetLibrary'
      ? 'setList'
      : sourceLibrary === 'MixtapeLibrary'
        ? 'mixtapeList'
        : 'songList'
  runtime.libraryTree = {
    uuid: 'test',
    dirName: 'library',
    type: 'root',
    children: [
      {
        uuid: 'source',
        dirName: sourceLibrary,
        type: 'library',
        children: ['a', 'b', 'outside'].map((uuid) => ({ uuid, dirName: uuid, type }))
      }
    ]
  }
  const { id } = saved.save('test', sourceLibrary, 'Morning', {
    scope: 'selection',
    targets: [
      { kind: 'playlist', uuid: 'a' },
      { kind: 'playlist', uuid: 'b' }
    ],
    filters: [{ key: 'title', filterActive: true, filterValue: 'Sun' }]
  })
  const entry = saved.get('test', id)!
  const run = () => runLocalSavedFilterMenuAction('playlist.emptyPlaylist', entry, runtime)
  return { runtime, saved, entry, run }
}

describe('empty smart playlist', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
    vi.stubGlobal('window', {
      electron: { process: { platform: 'win32' }, ipcRenderer: { invoke } }
    })
    dialog.mockResolvedValue('confirm')
    emitter.on('songsRemoved', removed)
    emitter.on('playlistContentChanged', changed)
    emitter.on('setList/itemsChanged', setChanged)
  })
  afterEach(() => {
    emitter.off('songsRemoved', removed)
    emitter.off('playlistContentChanged', changed)
    emitter.off('setList/itemsChanged', setChanged)
    vi.unstubAllGlobals()
    vi.resetAllMocks()
  })

  it.each(['FilterLibrary', 'CuratedLibrary'] as const)(
    'only recycles verified matches in the selected %s sources and keeps the rule',
    async (library) => {
      const { run, entry, saved, runtime } = setup(library)
      const playing = runtime.playingData
      playing.playingSongListUUID = 'a'
      playing.playingSongListData = [matching('a'), other] as ISongInfo[]
      playing.playingSong = playing.playingSongListData[0]
      invoke.mockImplementation(async (channel, payload) => {
        if (channel === 'song-search:playlist-fast-load')
          return { hit: true, items: [matching(payload.songListUUID), other] }
        if (channel === 'delSongsAwaitable') return { success: 1, removedPaths: payload.filePaths }
        throw new Error(channel)
      })
      expect(await run()).toBe(true)
      expect(dialog).toHaveBeenCalledTimes(1)
      expect(dialog).toHaveBeenCalledWith(
        expect.objectContaining({
          destructive: true,
          confirmOnEnter: false,
          content: [
            t('savedFilters.emptyConfirm', { name: 'Morning', count: 2 }),
            t('savedFilters.emptyLocalHint', { count: 2 }),
            t('savedFilters.emptyKeepRules')
          ]
        })
      )
      const reads = ['a', 'b'].map((songListUUID) => [
        'song-search:playlist-fast-load',
        { songListUUID }
      ])
      expect(invoke.mock.calls).toEqual([
        ...reads,
        ...reads,
        ...['a', 'b'].map((uuid) => [
          'delSongsAwaitable',
          { songListPath: 'library/' + library + '/' + uuid, filePaths: [matching(uuid).filePath] }
        ])
      ])
      expect(removed).toHaveBeenCalledWith({
        listUUID: entry.id,
        paths: [matching('a').filePath, matching('b').filePath]
      })
      expect(changed).toHaveBeenCalledWith({ uuids: ['a', 'b'] })
      expect(playing.playingSong).toBeNull()
      expect(playing.playingSongListData).toEqual([other])
      expect(saved.get('test', entry.id)).toBe(entry)
      expect(runtime.isProgressing).toBe(false)
    }
  )

  it('removes SET occurrences by ID, leaving other occurrences of the same file intact', async () => {
    const { run, entry } = setup('SetLibrary')
    invoke.mockImplementation(async (channel, uuid) => {
      if (channel === 'setList:remove-items') return uuid.length
      if (channel !== 'setList:load-items') throw new Error(channel)
      return {
        scanData: [
          { ...matching('shared'), setItemId: uuid + '1' },
          { ...matching('shared'), setItemId: uuid + '2' },
          { ...matching('shared'), title: 'Other', setItemId: uuid + '3' }
        ]
      }
    })
    await run()
    expect(mutations()).toEqual([
      ['setList:remove-items', ['a1', 'a2']],
      ['setList:remove-items', ['b1', 'b2']]
    ])
    expect(removed).toHaveBeenCalledWith({ listUUID: entry.id, itemIds: ['a1', 'a2', 'b1', 'b2'] })
    expect(removed).toHaveBeenCalledWith({ listUUID: 'a', itemIds: ['a1', 'a2'] })
    expect(setChanged).toHaveBeenCalledWith({ uuids: ['a', 'b'] })
  })

  it('removes only matching Mixtape clips and refreshes an incomplete source without guessing IDs', async () => {
    const { run, entry, runtime } = setup('MixtapeLibrary')
    invoke.mockImplementation(async (channel, { playlistId }) => {
      if (channel === 'mixtape:remove') return { removed: playlistId === 'a' ? 2 : 1 }
      if (channel !== 'mixtape:list') throw new Error(channel)
      return {
        items: ['Sunrise', 'Sunset', 'Other'].map((title, index) => ({
          id: playlistId + index,
          filePath: '/music/shared.wav',
          infoJson: JSON.stringify({ title })
        }))
      }
    })
    await run()
    expect(mutations()).toEqual([
      ['mixtape:remove', { playlistId: 'a', itemIds: ['a0', 'a1'] }],
      ['mixtape:remove', { playlistId: 'b', itemIds: ['b0', 'b1'] }]
    ])
    expect(removed).toHaveBeenCalledWith({ listUUID: entry.id, itemIds: ['a0', 'a1'] })
    expect(removed).toHaveBeenCalledWith({ listUUID: 'a', itemIds: ['a0', 'a1'] })
    expect(changed).toHaveBeenCalledWith({ uuids: ['b'] })
    expect(setChanged).not.toHaveBeenCalled()
    expect(dialog.mock.calls.at(-1)?.[0].content).toEqual([t('savedFilters.emptyIncomplete')])
    expect(runtime.isProgressing).toBe(false)
  })

  it('only clears rows actually moved when recycling partially fails', async () => {
    const { run, entry } = setup()
    invoke.mockImplementation(async (channel, payload) => {
      if (channel === 'delSongsAwaitable')
        return { success: 1, failed: 1, removedPaths: [matching('a').filePath] }
      return {
        hit: true,
        items: payload.songListUUID === 'a' ? [matching('a'), matching('b')] : []
      }
    })
    await run()
    expect(removed).toHaveBeenCalledWith({ listUUID: entry.id, paths: [matching('a').filePath] })
    expect(dialog.mock.calls.at(-1)?.[0].content).toEqual([t('savedFilters.emptyIncomplete')])
  })

  it('blocks an obsolete filter instead of removing all tracks from its sources', async () => {
    const { run, entry } = setup()
    entry.filters[0].key = 'unknown-column'
    await run()
    expect(invoke).not.toHaveBeenCalled()
    expect(dialog.mock.calls[0][0].content).toEqual([t('savedFilters.emptyInvalidRules')])
  })

  it('shows progress for a slow scan and releases the task before confirmation', async () => {
    const { run, runtime } = setup()
    const progress = vi.fn()
    vi.useFakeTimers()
    emitter.on('renderer-progressSet', progress)
    try {
      invoke.mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, 500))
        return { hit: true, items: [matching('a')] }
      })
      dialog.mockResolvedValueOnce('cancel')
      const pending = run()
      expect(runtime.isProgressing).toBe(true)
      await vi.advanceTimersByTimeAsync(350)
      expect(progress.mock.calls[0][0].titleKey).toBe('savedFilters.emptyChecking')
      await vi.advanceTimersByTimeAsync(200)
      await pending
      expect(progress.mock.calls[1][0]).toEqual({ id: progress.mock.calls[0][0].id, dismiss: true })
      expect(runtime.isProgressing).toBe(false)
      expect(mutations()).toEqual([])
    } finally {
      vi.useRealTimers()
      emitter.off('renderer-progressSet', progress)
    }
  })

  it.each(['cancel', 'empty', 'busy', 'switched', 'edited', 'replaced'] as const)(
    'does not write when the operation is %s',
    async (scenario) => {
      const { run, entry, saved, runtime } = setup()
      let id = 'a'
      invoke.mockImplementation(async (_channel, payload) => ({
        hit: true,
        items: scenario !== 'empty' && payload.songListUUID === 'a' ? [matching(id)] : []
      }))
      dialog.mockImplementationOnce(async () => {
        if (scenario === 'busy') runtime.isProgressing = true
        if (scenario === 'switched') runtime.libraryTree.uuid = 'another'
        if (scenario === 'edited') saved.update('test', { ...entry, name: 'Edited' })
        if (scenario === 'replaced') id = 'replacement'
        return scenario === 'cancel' ? 'cancel' : 'confirm'
      })
      await run()
      expect(mutations()).toEqual([])
      expect(removed).not.toHaveBeenCalled()
      expect(runtime.isProgressing).toBe(scenario === 'busy')
      if (scenario === 'empty') expect(dialog.mock.calls[0][0].confirmShow).toBe(false)
      if (scenario === 'replaced')
        expect(dialog.mock.calls[1][0].content).toEqual([t('savedFilters.emptyChanged')])
    }
  )

  it.each([
    'RekordboxDesktop',
    'SeratoLibrary',
    'TraktorLibrary',
    'EngineDjLibrary',
    'PioneerUsb'
  ] as const)('does not offer or dispatch emptying for %s', async (library) => {
    expect(
      buildSavedFilterContextMenuArr(library)
        .flat()
        .map((item) => item.menuName)
    ).not.toContain('playlist.emptyPlaylist')
    expect(await setup(library).run()).toBe(false)
    expect(invoke).not.toHaveBeenCalled()
    expect(dialog).not.toHaveBeenCalled()
  })
})
