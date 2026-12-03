import globalCallShortcutDialog from '@renderer/components/globalCallShortcutDialog'
import playerGlobalShortcutDialog from '@renderer/components/playerGlobalShortcutDialog'
import { ensurePlayerGlobalShortcuts } from '@renderer/components/settingDialogRuntimeDefaults'
import type { PlayerGlobalShortcutAction } from 'src/types/globals'
import type { SettingDialogRuntimeStore } from './context'
import type { SettingId } from './settingsCatalog'
import { useRecentSettings } from './useRecentSettings'

const settingIdByShortcutAction: Record<
  PlayerGlobalShortcutAction | 'seekPercentModifier',
  SettingId
> = {
  togglePlayPause: 'shortcutTogglePlayPause',
  fastForward: 'shortcutFastForward',
  fastBackward: 'shortcutFastBackward',
  nextSong: 'shortcutNextSong',
  previousSong: 'shortcutPreviousSong',
  seekPercentModifier: 'shortcutSeekPercent'
}

export const useShortcutDialogs = (runtime: SettingDialogRuntimeStore) => {
  const { rememberRecentSetting } = useRecentSettings()
  let open = false
  const edit = async (setting: SettingId, show: () => Promise<'success' | 'cancel'>) => {
    if (open) return
    open = true
    try {
      if ((await show()) === 'success') rememberRecentSetting(setting)
    } finally {
      open = false
    }
  }

  const openPlayerShortcut = (action: PlayerGlobalShortcutAction | 'seekPercentModifier') =>
    edit(settingIdByShortcutAction[action], () => {
      ensurePlayerGlobalShortcuts(runtime)
      return playerGlobalShortcutDialog(action)
    })

  return {
    globalCallShortcutHandle: () => edit('globalCallShortcut', globalCallShortcutDialog),
    playerGlobalShortcutHandle: openPlayerShortcut
  }
}
