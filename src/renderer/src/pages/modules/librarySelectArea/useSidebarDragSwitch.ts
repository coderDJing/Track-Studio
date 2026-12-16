import { onUnmounted, type Ref } from 'vue'
import { isSongCartDrag } from '@renderer/utils/songCart/songCartDragOut'
import {
  handleRecycleBinDragOver,
  handleRecycleBinDrop
} from '@renderer/utils/songCart/recycleBinIconDrop'
import { isQqTarget, qqDragMime, qqDropTarget } from '@renderer/utils/qqMusic'
import { getNeteaseStatus } from '@renderer/utils/neteaseActions'

export interface SidebarSwitchIcon {
  name: string
}

const DRAG_SWITCH_DWELL_MS = 320

export function useSidebarDragSwitch<T extends SidebarSwitchIcon>(params: {
  selectedIcon: Ref<SidebarSwitchIcon>
  songDragCartOnly: () => boolean
  recycleBinDropHover: Ref<boolean>
  selectLibraryIcon: (item: T) => void
  activateIcon: (item: T) => void
}) {
  let dwellTimer: ReturnType<typeof setTimeout> | null = null
  let hoveredIconName = ''
  let switchGeneration = 0

  const cancelPendingSwitch = () => {
    switchGeneration += 1
    hoveredIconName = ''
    if (dwellTimer) {
      clearTimeout(dwellTimer)
      dwellTimer = null
    }
  }

  const handleGlobalDragEnd = () => {
    cancelPendingSwitch()
    params.recycleBinDropHover.value = false
  }

  window.addEventListener('dragend', handleGlobalDragEnd, true)
  window.addEventListener('drop', handleGlobalDragEnd, true)

  onUnmounted(() => {
    cancelPendingSwitch()
    window.removeEventListener('dragend', handleGlobalDragEnd, true)
    window.removeEventListener('drop', handleGlobalDragEnd, true)
  })

  const iconDragEnter = (event: DragEvent, item: T) => {
    if (event.dataTransfer?.types.includes(qqDragMime)) {
      qqDropTarget.value = isQqTarget(item.name) ? item.name : ''
      return
    }
    if (item.name === 'QqMusicLibrary' || item.name === 'RecycleBin') {
      cancelPendingSwitch()
      return
    }
    const cartDrag = isSongCartDrag()
    const isSongDrag = cartDrag || event.dataTransfer?.types?.includes('application/x-song-drag')
    if (!isSongDrag || item.name === params.selectedIcon.value.name) {
      cancelPendingSwitch()
      return
    }
    if (!cartDrag && params.songDragCartOnly()) {
      cancelPendingSwitch()
      return
    }
    if (hoveredIconName === item.name && dwellTimer) return
    cancelPendingSwitch()
    hoveredIconName = item.name
    const generation = switchGeneration
    dwellTimer = setTimeout(() => {
      dwellTimer = null
      if (generation !== switchGeneration || hoveredIconName !== item.name) return
      if (item.name === 'NeteaseLibrary') {
        void getNeteaseStatus().then((status) => {
          if (!status.loggedIn) return
          if (generation !== switchGeneration || hoveredIconName !== item.name) return
          params.selectLibraryIcon(item)
        })
        return
      }
      params.activateIcon(item)
    }, DRAG_SWITCH_DWELL_MS)
  }

  const iconDragOver = (event: DragEvent, item: T) => {
    if (item.name === 'RecycleBin') {
      params.recycleBinDropHover.value = handleRecycleBinDragOver(event)
    }
  }

  const iconDragLeave = (event: DragEvent, item: T) => {
    const current = event.currentTarget
    const related = event.relatedTarget
    if (current instanceof Node && related instanceof Node && current.contains(related)) return
    if (hoveredIconName === item.name) cancelPendingSwitch()
    if (item.name === 'RecycleBin') params.recycleBinDropHover.value = false
  }

  const iconDrop = (event: DragEvent, item: T) => {
    cancelPendingSwitch()
    if (item.name !== 'RecycleBin') return
    params.recycleBinDropHover.value = false
    void handleRecycleBinDrop(event)
  }

  return {
    iconDragEnter,
    iconDragOver,
    iconDragLeave,
    iconDrop
  }
}
