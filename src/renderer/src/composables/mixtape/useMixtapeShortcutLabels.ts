import { computed } from 'vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { t } from '@renderer/utils/translate'
import { redoChords, undoChord } from './mixtapeShortcuts'

export function useMixtapeShortcutLabels() {
  const runtime = useRuntimeStore()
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
