import { onBeforeUnmount, onMounted } from 'vue'
import emitter from '@renderer/utils/mitt'
import { createClickThroughGuard } from '@renderer/utils/clickThroughGuard'

const CONTEXT_MENU_SELECTOR = '[data-frkb-context-menu="true"]'

type IpcListener = (...args: never[]) => void

export type MixtapeLifecycleListenerBindings = {
  applyInitialPayload: () => void
  onWindowMaximizedChange: (maximized: boolean) => void
  ipcListeners: ReadonlyArray<readonly [channel: string, listener: IpcListener]>
  onPlaylistContentChanged: (payload: { uuids?: string[] } | null) => void
  onGlobalPointerDown: (event: PointerEvent) => void
  onWindowKeydown: (event: KeyboardEvent) => void
  onCleanup?: () => void
}

export function useMixtapeLifecycleListeners(bindings: MixtapeLifecycleListenerBindings) {
  const clickThroughGuard = createClickThroughGuard()

  const hasOpenContextMenu = () => !!document.querySelector(CONTEXT_MENU_SELECTOR)
  const isInsideContextMenu = (target: EventTarget | null) => {
    const element = target as Element | null
    return !!element?.closest(CONTEXT_MENU_SELECTOR)
  }

  const handleContextMenuPointerDownCapture = (event: PointerEvent) => {
    if (event.button !== 0 || !hasOpenContextMenu() || isInsideContextMenu(event.target)) return
    clickThroughGuard.markFromPointer(event)
    event.preventDefault()
    event.stopPropagation()
  }

  const handleContextMenuClickCapture = (event: MouseEvent) => {
    clickThroughGuard.suppressClickIfNeeded(event)
  }

  const handleWindowMax = (_event: unknown, next: boolean) => {
    bindings.onWindowMaximizedChange(!!next)
  }

  const handlePlaylistChanged = (payload?: { uuids?: string[] } | null) => {
    bindings.onPlaylistContentChanged(payload ?? null)
  }

  onMounted(() => {
    bindings.applyInitialPayload()
    for (const [channel, listener] of bindings.ipcListeners) {
      window.electron.ipcRenderer.on(channel, listener)
    }
    window.electron.ipcRenderer.on('mixtapeWindow-max', handleWindowMax)
    emitter.on('playlistContentChanged', handlePlaylistChanged)
    window.addEventListener('pointerdown', handleContextMenuPointerDownCapture, true)
    window.addEventListener('click', handleContextMenuClickCapture, true)
    window.addEventListener('pointerdown', bindings.onGlobalPointerDown, true)
    window.addEventListener('keydown', bindings.onWindowKeydown)
  })

  onBeforeUnmount(() => {
    for (const [channel, listener] of bindings.ipcListeners) {
      try {
        window.electron.ipcRenderer.removeListener(channel, listener)
      } catch {}
    }
    try {
      window.electron.ipcRenderer.removeListener('mixtapeWindow-max', handleWindowMax)
    } catch {}
    try {
      emitter.off('playlistContentChanged', handlePlaylistChanged)
    } catch {}
    try {
      window.removeEventListener('pointerdown', handleContextMenuPointerDownCapture, true)
      window.removeEventListener('click', handleContextMenuClickCapture, true)
      window.removeEventListener('pointerdown', bindings.onGlobalPointerDown, true)
      window.removeEventListener('keydown', bindings.onWindowKeydown)
    } catch {}
    bindings.onCleanup?.()
    clickThroughGuard.clear()
  })
}
