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
  createNeteaseDownloadedMenuArr,
  createNeteaseSetStreamMenuArr,
  createNeteaseStreamMenuArr
} from './songItemContextMenuMenus'

const menuNames = (groups: Array<Array<{ menuName: string }>>): string[] =>
  groups.flat().map((item) => item.menuName)

describe('library menu layout', () => {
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
