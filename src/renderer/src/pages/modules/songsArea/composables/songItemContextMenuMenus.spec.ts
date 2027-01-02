// Run: pnpm exec vitest run src/renderer/src/pages/modules/songsArea/composables/songItemContextMenuMenus.spec.ts
import { describe, expect, it, vi } from 'vitest'
import { arrangeLibraryMenu } from '@renderer/components/libraryMenuLayout'
import type { IMenu } from '../../../../../../types/globals'

vi.mock('@renderer/utils/libraryTransfer', () => ({
  resolveLibraryTransferActionModeForSongList: () => 'copy'
}))

import {
  createDefaultMenuArr,
  createRecycleMenuArr,
  createSavedFilterMenuArr,
  createNeteaseDownloadedMenuArr,
  createNeteaseSetStreamMenuArr,
  createNeteaseStreamMenuArr
} from './songItemContextMenuMenus'

const menuNames = (groups: Array<Array<{ menuName: string }>>): string[] =>
  groups.flat().map((item) => item.menuName)

describe('library menu layout', () => {
  it('offers USB export for local tracks and SET selections without exposing stream-only URLs', () => {
    for (const items of [createDefaultMenuArr('local'), createSavedFilterMenuArr('SetLibrary')]) {
      const layout = arrangeLibraryMenu(items, 'tracks')
      const menu = layout.flat().find((m) => m.menuName === 'common.menuExport')
      expect(menu?.children?.map((m) => m.menuName)).toContain('usbImport.menu')
    }
    expect(menuNames(createNeteaseStreamMenuArr(false))).not.toContain('usbImport.menu')
    expect(menuNames(createNeteaseSetStreamMenuArr())).not.toContain('usbImport.menu')
  })

  const leaves = (items: IMenu[]): string[] =>
    items.flatMap((item) => (item.children ? leaves(item.children) : [item.menuName]))

  it.each([
    [createDefaultMenuArr('local'), 'library.addToSet'],
    [createNeteaseStreamMenuArr(false), 'netease.downloadToLocal'],
    [createRecycleMenuArr(), 'recycleBin.restoreToOriginal']
  ] as const)('keeps every available action and prioritizes the source action', (groups, first) => {
    const layout = arrangeLibraryMenu(groups, 'tracks')
    expect(layout[0][0].menuName).toBe(first)
    expect(leaves(layout.flat()).sort()).toEqual(leaves(groups.flat()).sort())
  })

  it.each(['tracks', 'playlist'] as const)(
    'keeps calculateSetDuration at top level instead of nesting it under tools (%s)',
    (scope) => {
      const groups: IMenu[][] = [
        [{ menuName: 'tracks.editMetadata' }],
        [{ menuName: 'tracks.clearTrackCache' }],
        [{ menuName: 'playlist.calculateSetDuration' }]
      ]
      const layout = arrangeLibraryMenu(groups, scope)
      const topLevelNames = layout.flat().map((item) => item.menuName)
      expect(topLevelNames).toContain('playlist.calculateSetDuration')
    }
  )
})

describe('NetEase song context menus: re-analyze availability', () => {
  it('hides re-analyze for NetEase playlist rows that are not downloaded', () => {
    const names = menuNames(createNeteaseStreamMenuArr(false))
    expect(names).not.toContain('tracks.clearTrackCache')
    expect(names).toContain('netease.downloadToLocal')
  })

  it('shows re-analyze for already-downloaded NetEase playlist rows', () => {
    const names = menuNames(createNeteaseStreamMenuArr(true))
    expect(names).toContain('tracks.clearTrackCache')
    expect(names).toContain('netease.removeLocalFile')
    expect(names).not.toContain('netease.downloadToLocal')
  })

  it('shows re-analyze in the downloaded-files view', () => {
    const names = menuNames(createNeteaseDownloadedMenuArr('netease-downloaded'))
    expect(names).toContain('tracks.clearTrackCache')
  })

  it('does not show re-analyze for pending or preview rows inside a SET', () => {
    const names = menuNames(createNeteaseSetStreamMenuArr())
    expect(names).not.toContain('tracks.clearTrackCache')
  })
})

describe('local smart playlist context menus', () => {
  it.each(['FilterLibrary', 'CuratedLibrary'] as const)(
    'exposes the full track menu including deleteAllAbove for %s smart playlists',
    (sourceLibrary) => {
      const names = menuNames(createSavedFilterMenuArr(sourceLibrary))
      expect(names).toContain('tracks.exportTracks')
      expect(names).toContain('rekordboxDesktop.menuCreatePlaylistFromSelectedTracks')
      expect(names).toContain('rekordboxXmlExport.menuExportSelectedTracks')
      expect(names).toContain('library.writeToSeratoPlaylist')
      expect(names).toContain('library.writeToTraktorPlaylist')
      expect(names).toContain('library.writeToEngineDjPlaylist')
      expect(names).toContain('library.moveToFilter')
      expect(names).toContain('library.moveToCurated')
      expect(names).toContain('library.copyToFilter')
      expect(names).toContain('library.copyToCurated')
      expect(names).toContain('library.addToSet')
      expect(names).toContain('library.addToMixtape')
      expect(names).toContain('tracks.deleteTracks')
      expect(names).toContain('tracks.deleteAllAbove')
      expect(names).toContain('tracks.editMetadata')
      expect(names).toContain('metadata.autoFillMenu')
      expect(names).toContain('tracks.convertFormat')
      expect(names).toContain('tracks.clearTrackCache')
      expect(names).toContain('stemSeparation.menu')
      expect(names).toContain('bpmFix.menu')
    }
  )

  it('uses copy-only transfers and removeFromSet for SetLibrary smart playlists', () => {
    const names = menuNames(createSavedFilterMenuArr('SetLibrary'))
    expect(names).toContain('library.copyToFilter')
    expect(names).toContain('library.copyToCurated')
    expect(names).toContain('library.removeFromSet')
    expect(names).not.toContain('library.moveToFilter')
    expect(names).not.toContain('library.moveToCurated')
    expect(names).not.toContain('tracks.deleteAllAbove')
    expect(names).not.toContain('tracks.deleteTracks')

    const streamNames = menuNames(
      createSavedFilterMenuArr('SetLibrary', { setHasNeteaseStream: true })
    )
    expect(streamNames).toContain('netease.downloadToLocal')
    expect(streamNames).toContain('library.removeFromSet')
    expect(streamNames).not.toContain('tracks.clearTrackCache')
  })

  it('keeps Mixtape actions including locateInMixtape for MixtapeLibrary smart playlists', () => {
    const names = menuNames(createSavedFilterMenuArr('MixtapeLibrary'))
    expect(names).toContain('savedFilters.locateInMixtape')
    expect(names).toContain('tracks.exportTracks')
    expect(names).toContain('library.copyToFilter')
    expect(names).toContain('library.copyToCurated')
    expect(names).toContain('library.addToSet')
    expect(names).toContain('library.addToMixtape')
    expect(names).toContain('tracks.deleteTracks')
    expect(names).toContain('tracks.editMetadata')
    expect(names).toContain('tracks.clearTrackCache')
    expect(names).toContain('bpmFix.menu')
    expect(names).not.toContain('tracks.deleteAllAbove')
  })
})
