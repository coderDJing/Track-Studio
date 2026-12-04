import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { redoChords, undoChord } from './mixtapeShortcuts'

export function useMixtapeShortcutLabels() {
  const runtime = useRuntimeStore()
  const { t } = useI18n()
  const isMac = computed(() => runtime.platform === 'Mac')

  function formatChord(chord: string) {
    const mac = isMac.value
    return chord
      .split('+')
      .map((key) => {
        if (key === 'Mod') return mac ? '⌘' : 'Ctrl'
        if (mac && key === 'Alt') return '⌥'
        if (mac && key === 'Shift') return '⇧'
        if (key === 'Click' || key === 'Drag' || key === 'Space' || key === 'Wheel')
          return t('mixtape.shortcuts.' + key)
        return key
      })
      .join(mac ? ' ' : '+')
  }

  return {
    isMac,
    formatChord,
    undoShortcut: computed(() => formatChord(undoChord)),
    redoShortcut: computed(() => formatChord(redoChords(isMac.value)[0]))
  }
}
