import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { usePioneerUsbPlaylistDrop } from './usePioneerUsbPlaylistDrop'
import type { IPioneerPlaylistTreeNode, ISongInfo } from 'src/types/globals'
const { write, openUsbImport } = vi.hoisted(() => ({ write: vi.fn(), openUsbImport: vi.fn() }))
vi.mock('@renderer/utils/openUsbImport', () => ({ openUsbImport }))
vi.mock('@renderer/utils/pioneerUsbWrite', () => ({
  prepareAndApplyPioneerUsbWrite: write,
  showPioneerUsbWriteError: vi.fn()
}))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
const fixture = (targetType = 'oneLibrary') => {
  type Params = Parameters<typeof usePioneerUsbPlaylistDrop>[0]
  const songs = [7, 8].map(
    (trackId) =>
      ({
        filePath: `D:\\Contents\\${trackId}.mp3`,
        mixtapeItemId: `usb:11:${trackId}`,
        externalSourceKind: 'usb',
        pioneerUsbSource: { rootPath: 'D:\\', libraryType: 'oneLibrary', trackId }
      }) as ISongInfo
  )
  const runtime = {
    songDragActive: true,
    draggingSongFilePaths: songs.map((song) => song.filePath),
    dragSourceMixtapeItemIds: songs.map((song) => song.mixtapeItemId!),
    externalLibraryDrag: { playlist: songs, selected: songs },
    playingData: { playingSongListData: [] }
  } as unknown as Params['runtime']
  return {
    runtime,
    songs,
    ...usePioneerUsbPlaylistDrop({
      runtime,
      enabled: ref(true),
      rootPath: ref('D:\\'),
      libraryType: ref(targetType)
    })
  }
}
const node = { id: 12, name: 'Target', isFolder: false } as IPioneerPlaylistTreeNode
const event = { dataTransfer: { dropEffect: 'none' } } as DragEvent
beforeEach(() => {
  vi.resetAllMocks()
  write.mockResolvedValue({ deletedTrackCount: 0 })
})
afterEach(() => {
  vi.unstubAllGlobals()
})
describe('dragging existing USB songs into another playlist', () => {
  it('adds membership without removing or copying source tracks', async () => {
    const state = fixture()
    const original = [...state.runtime.playingData.playingSongListData]
    expect(state.dragOver(event, node)).toBe(true)
    expect(event.dataTransfer?.dropEffect).toBe('copy')
    await state.drop(event, node)
    expect(write).toHaveBeenCalledExactlyOnceWith(
      {
        rootPath: 'D:\\',
        libraryType: 'oneLibrary',
        operation: { kind: 'add-to-playlist', playlistId: 12, trackIds: [7, 8] }
      },
      'Target'
    )
    expect(state.runtime.playingData.playingSongListData).toEqual(original)
  })
  it.each(['different-drive', 'new-audio', 'other-library', 'folder'])(
    'rejects a %s drop without writing',
    async (invalid) => {
      const state = fixture()
      if (invalid === 'different-drive') state.songs[0].pioneerUsbSource!.rootPath = 'F:\\'
      if (invalid === 'new-audio') state.songs[0].pioneerUsbSource = undefined
      if (invalid === 'other-library')
        state.songs[0].pioneerUsbSource!.libraryType = 'deviceLibrary'
      await state.drop(event, invalid === 'folder' ? { ...node, isFolder: true } : node)
      expect(write).not.toHaveBeenCalled()
      expect(openUsbImport).not.toHaveBeenCalled()
      expect(state.pending.value).toBe(false)
    }
  )
})

describe('import by dragging audio to a USB playlist', () => {
  it.each(['deviceLibrary', 'oneLibrary'])(
    'respects the selected %s and playlist',
    async (libraryType) => {
      const state = fixture(libraryType)
      const files = ['C:\\Music\\a.mp3', 'C:\\Music\\b.wav']
      state.runtime.externalLibraryDrag = null
      state.runtime.draggingSongFilePaths = files
      expect(state.dragOver(event, node)).toBe(true)
      expect(state.targetId.value).toBe(node.id)
      await state.drop(event, node)
      expect(openUsbImport).toHaveBeenCalledExactlyOnceWith({
        rootPath: 'D:\\',
        libraryType,
        playlistId: node.id,
        filePaths: files
      })
      expect(state.pending.value).toBe(false)
      expect(write).not.toHaveBeenCalled()
    }
  )
  it('reads native file objects at drop and ignores text payloads', async () => {
    const state = fixture()
    state.runtime.songDragActive = false
    state.runtime.externalLibraryDrag = null
    vi.stubGlobal('window', { api: { showFilesPath: () => '/Users/Test/Music/demo.wav' } })
    const external = { dataTransfer: { types: ['Files'], files: [{}] } } as unknown as DragEvent
    expect(state.dragOver(external, node)).toBe(true)
    await state.drop(external, node)
    expect(openUsbImport).toHaveBeenCalledWith(
      expect.objectContaining({ filePaths: ['/Users/Test/Music/demo.wav'] })
    )
    expect(await state.drop(event, node)).toBe(false)
    expect(openUsbImport).toHaveBeenCalledOnce()
  })
  it('keeps folders, history, smart playlists, Engine DJ and restricted drags out of import', async () => {
    for (const library of ['oneLibrary', 'engineLibrary']) {
      const state = fixture(library)
      state.runtime.externalLibraryDrag = null
      state.runtime.draggingSongFilePaths = ['C:/Music/test.mp3']
      for (const attrs of [
        { isHistory: true },
        { isFolder: true },
        { isSmartPlaylist: true },
        { isAllTracks: true }
      ])
        await state.drop(event, { ...node, ...attrs })
      if (library === 'engineLibrary') await state.drop(event, node)
      state.runtime.songDragCartOnly = true
      await state.drop(event, node)
      state.runtime.songDragCartOnly = false
      state.runtime.draggingSongFilePaths.push('https://example.test/music')
      await state.drop(event, node)
    }
    expect(openUsbImport).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
  })
})
