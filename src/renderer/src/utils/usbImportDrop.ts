import type { useRuntimeStore } from '@renderer/stores/runtime'

type Runtime = ReturnType<typeof useRuntimeStore>
const isLocal = (file: string) => /^(?:[a-z]:[\\/]|\/(?!\/))/i.test(file)

/** File objects only become available at drop. Never trust paths in a drag's text payload. */
export function isUsbImportDrag(event: DragEvent, runtime: Runtime) {
  if (runtime.isProgressing || runtime.dragItemData || runtime.dragTableHeader) return false
  if (!runtime.songDragActive)
    return !!(event.dataTransfer?.types?.includes('Files') || event.dataTransfer?.files?.length)
  if (runtime.songDragCartOnly || runtime.songDragMode === 'external') return false
  // Same-library USB membership has its own operation. A mixed or stale USB
  // selection must never turn into a new audio import.
  if (
    runtime.externalLibraryDrag?.selected.some(
      (song) => song.pioneerUsbSource || song.externalSourceKind === 'usb'
    )
  )
    return false
  const files = runtime.draggingSongFilePaths
  return files.length > 0 && files.every(isLocal)
}

export function usbImportDropFiles(event: DragEvent, runtime: Runtime): string[] {
  if (!isUsbImportDrag(event, runtime)) return []
  if (runtime.songDragActive) return [...runtime.draggingSongFilePaths]
  const files = Array.from(event.dataTransfer?.files ?? [], (file) =>
    window.api.showFilesPath(file)
  )
  return files.every(isLocal) ? files : []
}
