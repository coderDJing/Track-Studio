<script setup lang="ts">
import { computed, inject } from 'vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { t } from '@renderer/utils/translate'
import { formatSeekPercentModifierSettingValue } from '@shared/playerGlobalShortcuts'
import { settingDialogContextKey, type SettingDialogContext } from './context'
import { useShortcutDialogs } from './useShortcutDialogs'
import SettingsPage from './SettingsPage.vue'
import SettingsGroup from './SettingsGroup.vue'
import SettingRow from './SettingRow.vue'

const ctx = inject<SettingDialogContext>(settingDialogContextKey)
if (!ctx) throw new Error('settingDialogContext is missing')

const { runtime, setSetting } = ctx
const { globalCallShortcutHandle, playerGlobalShortcutHandle } = useShortcutDialogs(
  runtime,
  setSetting
)

const seekPercentModifierDisplay = computed(() => {
  const formatted = formatSeekPercentModifierSettingValue(
    runtime.setting.playerGlobalShortcuts?.seekPercentModifier || ''
  )
  return formatted || t('shortcuts.globalSeekPercentShortcutOff')
})
</script>

<template>
  <SettingsPage page="shortcuts">
    <SettingsGroup title-key="settings.groups.windowShortcuts">
      <SettingRow id="globalCallShortcut" control-id="key-globalCallShortcut" stacked inline>
        <bubbleBoxTrigger
          id="key-globalCallShortcut"
          tag="button"
          type="button"
          class="settings-shortcut-value"
          :aria-description="runtime.setting.globalCallShortcut"
          :title="runtime.setting.globalCallShortcut"
          @click="globalCallShortcutHandle()"
        >
          {{ runtime.setting.globalCallShortcut }}
        </bubbleBoxTrigger>
      </SettingRow>
    </SettingsGroup>

    <SettingsGroup title-key="settings.groups.playerShortcuts">
      <SettingRow id="shortcutTogglePlayPause" control-id="key-shortcutTogglePlayPause" inline>
        <bubbleBoxTrigger
          id="key-shortcutTogglePlayPause"
          tag="button"
          type="button"
          class="settings-shortcut-value"
          :aria-description="runtime.setting.playerGlobalShortcuts.togglePlayPause"
          :title="runtime.setting.playerGlobalShortcuts.togglePlayPause"
          @click="playerGlobalShortcutHandle('togglePlayPause')"
        >
          {{ runtime.setting.playerGlobalShortcuts.togglePlayPause }}
        </bubbleBoxTrigger>
      </SettingRow>

      <SettingRow id="shortcutFastForward" control-id="key-shortcutFastForward" inline>
        <bubbleBoxTrigger
          id="key-shortcutFastForward"
          tag="button"
          type="button"
          class="settings-shortcut-value"
          :aria-description="runtime.setting.playerGlobalShortcuts.fastForward"
          :title="runtime.setting.playerGlobalShortcuts.fastForward"
          @click="playerGlobalShortcutHandle('fastForward')"
        >
          {{ runtime.setting.playerGlobalShortcuts.fastForward }}
        </bubbleBoxTrigger>
      </SettingRow>

      <SettingRow id="shortcutFastBackward" control-id="key-shortcutFastBackward" inline>
        <bubbleBoxTrigger
          id="key-shortcutFastBackward"
          tag="button"
          type="button"
          class="settings-shortcut-value"
          :aria-description="runtime.setting.playerGlobalShortcuts.fastBackward"
          :title="runtime.setting.playerGlobalShortcuts.fastBackward"
          @click="playerGlobalShortcutHandle('fastBackward')"
        >
          {{ runtime.setting.playerGlobalShortcuts.fastBackward }}
        </bubbleBoxTrigger>
      </SettingRow>

      <SettingRow id="shortcutNextSong" control-id="key-shortcutNextSong" inline>
        <bubbleBoxTrigger
          id="key-shortcutNextSong"
          tag="button"
          type="button"
          class="settings-shortcut-value"
          :aria-description="runtime.setting.playerGlobalShortcuts.nextSong"
          :title="runtime.setting.playerGlobalShortcuts.nextSong"
          @click="playerGlobalShortcutHandle('nextSong')"
        >
          {{ runtime.setting.playerGlobalShortcuts.nextSong }}
        </bubbleBoxTrigger>
      </SettingRow>

      <SettingRow id="shortcutPreviousSong" control-id="key-shortcutPreviousSong" inline>
        <bubbleBoxTrigger
          id="key-shortcutPreviousSong"
          tag="button"
          type="button"
          class="settings-shortcut-value"
          :aria-description="runtime.setting.playerGlobalShortcuts.previousSong"
          :title="runtime.setting.playerGlobalShortcuts.previousSong"
          @click="playerGlobalShortcutHandle('previousSong')"
        >
          {{ runtime.setting.playerGlobalShortcuts.previousSong }}
        </bubbleBoxTrigger>
      </SettingRow>

      <SettingRow id="shortcutSeekPercent" control-id="key-shortcutSeekPercent" inline>
        <bubbleBoxTrigger
          id="key-shortcutSeekPercent"
          tag="button"
          type="button"
          class="settings-shortcut-value"
          :aria-description="seekPercentModifierDisplay"
          :title="seekPercentModifierDisplay"
          @click="playerGlobalShortcutHandle('seekPercentModifier')"
        >
          {{ seekPercentModifierDisplay }}
        </bubbleBoxTrigger>
      </SettingRow>

      <div class="settings-group__footnote">
        <div>{{ t('shortcuts.playerGlobalShortcutsHint') }}</div>
        <div>{{ t('shortcuts.globalSeekPercentShortcutHint') }}</div>
      </div>
    </SettingsGroup>
  </SettingsPage>
</template>
