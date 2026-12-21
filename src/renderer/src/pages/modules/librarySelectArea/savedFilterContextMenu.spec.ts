// Run: pnpm exec vitest run src/renderer/src/pages/modules/librarySelectArea/savedFilterContextMenu.spec.ts
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IMenu, ISongInfo } from 'src/types/globals'
import { useRuntimeStore } from '@renderer/stores/runtime'
import type { SavedSongFilter } from '@renderer/stores/savedSongFilters'

const mockLoadMatchedTracks = vi.fn()
const mockAppendOrderedTracksToMixtape = vi.fn()
const mockStartAudioConvertFromFiles = vi.fn()
const mockOpenRekordboxXmlExportForSelectedTracks = vi.fn()
const mockOpenExternalLibraryPlaylistForSelectedTracks = vi.fn()

vi.mock('../songsArea/composables/exportSavedFilter', () => ({
  exportLocalSavedFilterToFolder: vi.fn(),
  loadLocalSavedFilterMatchedTracks: (...args: unknown[]) => mockLoadMatchedTracks(...args)
}))
vi.mock('@renderer/utils/mixtapePlaylistAppend', () => ({
  appendOrderedTracksToMixtape: (...args: unknown[]) => mockAppendOrderedTracksToMixtape(...args)
}))
vi.mock('@renderer/utils/audioConvertActions', () => ({
  startAudioConvertFromFiles: (...args: unknown[]) => mockStartAudioConvertFromFiles(...args)
}))
vi.mock('@renderer/utils/rekordboxXmlExport', () => ({
  openRekordboxXmlExportForSelectedTracks: (...args: unknown[]) =>
    mockOpenRekordboxXmlExportForSelectedTracks(...args)
}))
vi.mock('@renderer/utils/externalLibraryPlaylist', () => ({
  openExternalLibraryPlaylistForSelectedTracks: (...args: unknown[]) =>
    mockOpenExternalLibraryPlaylistForSelectedTracks(...args)
}))
vi.mock('@renderer/utils/libraryUtils', () => ({
  default: {
    findDirPathByUuid: (uuid: string) => (uuid === 'list-a' ? 'library/FilterLibrary/ListA' : ''),
    buildDisplayPathByUuid: (uuid: string) => (uuid === 'list-a' ? 'FilterLibrary/ListA' : '')
  }
}))
vi.mock('@renderer/components/confirmDialog', () => ({ default: vi.fn() }))

import {
  buildSavedFilterContextMenuArr,
  runLocalSavedFilterMenuAction
} from './savedFilterContextMenu'

const collectLeafNames = (groups: IMenu[][]): string[] => {
  const walk = (items: IMenu[]): string[] =>
    items.flatMap((item) => (item.children ? walk(item.children) : [item.menuName]))
  return walk(groups.flat())
}

describe('savedFilterContextMenu', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it.each(['FilterLibrary', 'CuratedLibrary'] as const)(
    'exposes full playlist-equivalent actions for %s smart playlists',
    (sourceLibrary) => {
      const groups = buildSavedFilterContextMenuArr(sourceLibrary)
      const names = collectLeafNames(groups)
      expect(names).toContain('playlist.showInLeftPane')
      expect(names).toContain('playlist.showInRightPane')
      expect(names).toContain('savedFilters.edit')
      expect(names).toContain('savedFilters.duplicate')
      expect(names).toContain('savedFilters.exportToFolder')
      expect(names).toContain('rekordboxDesktop.menuCreatePlaylistFromPlaylist')
      expect(names).toContain('library.writeToSeratoPlaylist')
      expect(names).toContain('library.writeToTraktorPlaylist')
      expect(names).toContain('library.writeToEngineDjPlaylist')
      expect(names).toContain('rekordboxXmlExport.menuExportPlaylist')
      expect(names).toContain('similarTracks.menu')
      expect(names).toContain('metadata.autoFillMenu')
      expect(names).toContain('playlist.batchRename')
      expect(names).toContain('fingerprints.analyzeAndAdd')
      expect(names).toContain('tracks.convertFormat')
      expect(names).toContain('tracks.convertNonMp3ToMp3')
      expect(names).toContain('tracks.analyzeMissingTracks')
      expect(names).toContain('tracks.reanalyzePlaylist')
      expect(names).toContain('playlist.calculateSetDuration')
      expect(names).toContain('library.addToMixtape')
      expect(names.slice(-2)).toEqual(['playlist.emptyPlaylist', 'savedFilters.remove'])
      expect(names).not.toContain('tracks.importTracks')
      expect(names).not.toContain('tracks.showInFileExplorer')
    }
  )

  it('adapts available menu actions for SetLibrary, MixtapeLibrary and DJ smart playlists', () => {
    const setNames = collectLeafNames(buildSavedFilterContextMenuArr('SetLibrary'))
    expect(setNames.slice(-2)).toEqual(['playlist.emptyPlaylist', 'savedFilters.remove'])
    expect(setNames).toContain('rekordboxXmlExport.menuExportPlaylist')
    expect(setNames).toContain('tracks.analyzeMissingTracks')
    expect(setNames).not.toContain('fingerprints.analyzeAndAdd')

    const mixNames = collectLeafNames(buildSavedFilterContextMenuArr('MixtapeLibrary'))
    expect(mixNames.slice(-2)).toEqual(['playlist.emptyPlaylist', 'savedFilters.remove'])
    expect(mixNames).toContain('savedFilters.exportToFolder')
    expect(mixNames).toContain('similarTracks.menu')
    expect(mixNames).toContain('playlist.calculateSetDuration')
    expect(mixNames).not.toContain('tracks.convertFormat')

    const djNames = collectLeafNames(buildSavedFilterContextMenuArr('RekordboxDesktop'))
    expect(djNames).toEqual([
      'playlist.showInLeftPane',
      'playlist.showInRightPane',
      'savedFilters.edit',
      'savedFilters.duplicate',
      'savedFilters.remove'
    ])
  })

  it('dispatches matched smart playlist tracks to Mixtape, audio convert and DJ exports', async () => {
    const runtime = useRuntimeStore()
    const entry = {
      id: 'saved-filter:1',
      name: 'Peak Techno',
      sourceLibrary: 'FilterLibrary',
      scope: 'library',
      targets: [],
      filters: []
    } as SavedSongFilter
    const tracks = [{ filePath: '/lib/a/1.wav', savedFilterSourceUuid: 'list-a' } as ISongInfo]
    mockLoadMatchedTracks.mockResolvedValue(tracks)
    mockStartAudioConvertFromFiles.mockResolvedValue({ status: 'started' })

    expect(await runLocalSavedFilterMenuAction('library.addToMixtape', entry, runtime)).toBe(true)
    expect(mockAppendOrderedTracksToMixtape).toHaveBeenCalledWith({
      entries: [
        {
          song: tracks[0],
          originPlaylistUuid: 'list-a',
          originPathSnapshot: 'FilterLibrary/ListA'
        }
      ]
    })

    expect(await runLocalSavedFilterMenuAction('tracks.convertFormat', entry, runtime)).toBe(true)
    expect(mockStartAudioConvertFromFiles).toHaveBeenCalledWith({
      files: ['/lib/a/1.wav'],
      allowedSourceExts: runtime.setting.audioExt,
      songListUUIDs: ['list-a']
    })

    expect(
      await runLocalSavedFilterMenuAction('rekordboxXmlExport.menuExportPlaylist', entry, runtime)
    ).toBe(true)
    expect(mockOpenRekordboxXmlExportForSelectedTracks).toHaveBeenCalledWith({
      tracks,
      sourceLibraryName: 'FilterLibrary',
      songListUUID: entry.id,
      playlistName: entry.name
    })

    expect(
      await runLocalSavedFilterMenuAction('library.writeToSeratoPlaylist', entry, runtime)
    ).toBe(true)
    expect(mockOpenExternalLibraryPlaylistForSelectedTracks).toHaveBeenCalledWith({
      tracks,
      kind: 'serato',
      playlistName: entry.name,
      localSource: { songListPathByFilePath: { '/lib/a/1.wav': 'library/FilterLibrary/ListA' } }
    })
  })
})
