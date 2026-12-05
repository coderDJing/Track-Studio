import rightClickMenu from '@renderer/components/rightClickMenu'
import type { IMenu } from 'src/types/globals'
import type { LibraryTransferTarget } from './libraryTransfer'

const playlistImportTargets = new Map<IMenu['menuName'], LibraryTransferTarget>([
  ['netease.importToFilter', 'FilterLibrary'],
  ['netease.importToCurated', 'CuratedLibrary'],
  ['netease.importToSet', 'SetLibrary'],
  ['netease.importToMixtape', 'MixtapeLibrary']
])
export const playlistImportMenuItems = Array.from(playlistImportTargets.keys(), (menuName) => ({
  menuName
}))
export const playlistImportTarget = (menuName: IMenu['menuName']) =>
  playlistImportTargets.get(menuName)

type StreamingLibraryMenuAction = 'downloaded' | 'sync' | 'login' | 'logout' | 'hide'

export async function openStreamingLibraryMenu(
  clickEvent: MouseEvent,
  options: { loggedIn: boolean; loginLabel: IMenu['menuName']; includeHideIcon?: boolean }
): Promise<StreamingLibraryMenuAction | null> {
  const groups: (IMenu & { action: StreamingLibraryMenuAction })[][] = [
    [{ menuName: 'netease.viewDownloaded', action: 'downloaded' }],
    options.loggedIn
      ? [
          { menuName: 'netease.sync', action: 'sync' },
          { menuName: 'netease.relogin', action: 'login' },
          { menuName: 'netease.logout', action: 'logout' }
        ]
      : [{ menuName: options.loginLabel, action: 'login' }]
  ]
  if (options.includeHideIcon) {
    groups.push([{ menuName: 'netease.hideLibraryIcon', action: 'hide' }])
  }
  const result = await rightClickMenu({ menuArr: groups, clickEvent })
  return result === 'cancel'
    ? null
    : (groups.flat().find(({ menuName }) => menuName === result.menuName)?.action ?? null)
}
