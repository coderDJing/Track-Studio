import type { SettingDialogRuntimeStore, SettingPersist } from './context'

export const djStorageDirs = [
  { id: 'rekordboxDesktopTrackStorageDir', name: 'Rekordbox' },
  { id: 'seratoTrackStorageDir', name: 'Serato' },
  { id: 'traktorTrackStorageDir', name: 'Traktor' },
  { id: 'engineDjTrackStorageDir', name: 'Engine DJ' }
] as const

type DirectoryId = (typeof djStorageDirs)[number]['id']

export const useDjStorageDirs = (runtime: SettingDialogRuntimeStore, persist: SettingPersist) => {
  const chooseDirectory = async (id: DirectoryId) => {
    const folders: unknown = await window.electron.ipcRenderer.invoke('select-folder', false)
    if (!Array.isArray(folders) || typeof folders[0] !== 'string') return
    const path = folders[0].trim()
    if (!path) return
    runtime.setting[id] = path
    await persist(id)
  }

  return { chooseDirectory }
}
