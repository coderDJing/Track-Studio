import { reactive, ref } from 'vue'
import type { SettingDialogRuntimeStore, SettingPersist } from './context'

export const djStorageDirs = [
  { id: 'rekordboxDesktopTrackStorageDir', name: 'Rekordbox' },
  { id: 'seratoTrackStorageDir', name: 'Serato' },
  { id: 'traktorTrackStorageDir', name: 'Traktor' },
  { id: 'engineDjTrackStorageDir', name: 'Engine DJ' }
] as const

type DirectoryId = (typeof djStorageDirs)[number]['id']

export const useDjStorageDirs = (
  runtime: { setting: Pick<SettingDialogRuntimeStore['setting'], DirectoryId> },
  persist: SettingPersist
) => {
  const choosing = ref(false)
  const errors = reactive<Partial<Record<DirectoryId, string>>>({})
  const chooseDirectory = async (id: DirectoryId) => {
    if (choosing.value) return
    choosing.value = true
    delete errors[id]
    let errorKey = 'settings.djDirectoryChooseFailed'
    try {
      const current = runtime.setting[id]
      const folders: unknown = await window.electron.ipcRenderer.invoke(
        'select-folder',
        false,
        current
      )
      if (!Array.isArray(folders) || typeof folders[0] !== 'string') return
      const path = folders[0].trim()
      if (!path || path === current) return
      errorKey = 'settings.djDirectorySaveFailed'
      await persist(id, { [id]: path })
    } catch {
      errors[id] = errorKey
    } finally {
      choosing.value = false
    }
  }

  return { chooseDirectory, choosing, errors }
}
