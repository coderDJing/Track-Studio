import { computed, shallowRef, ref, watch } from 'vue'
import type { IDir } from 'src/types/globals'
import type { AutoImportConfig } from '@shared/autoImport'
import { useAutoImport } from '@renderer/composables/useAutoImport'
import selectSongList from '@renderer/components/selectSongListDialog'
import confirm from '@renderer/components/confirmDialog'
import { t } from '@renderer/utils/translate'

// The picker also lists recent destinations. A playlist may have moved to another
// library since it was last used, so check the live Filter tree before saving.
function playlistPath(root: IDir | undefined, id: string): string {
  if (!root || !id) return ''
  for (const child of root.children ?? []) {
    if (!child.dirName) continue
    if (child.type === 'songList' && child.uuid === id) return child.dirName
    if (child.type !== 'dir') continue
    const nested = playlistPath(child, id)
    if (nested) return child.dirName + ' / ' + nested
  }
  return ''
}

export function useAutoImportDraft(tree: () => IDir) {
  const { state, loaded, busy: requestBusy, configure, refresh, openReview } = useAutoImport()
  const draft = shallowRef<AutoImportConfig>()
  const form = computed(() => draft.value ?? state.value.config)
  const dirty = computed(() => !!draft.value)
  const task = ref<'folder' | 'playlist' | 'save' | ''>('')
  const refreshing = ref(false)
  const error = ref('')
  const library = computed(() =>
    tree().children?.find((child) => child.type === 'library' && child.dirName === 'FilterLibrary')
  )
  const playlist = computed(() => playlistPath(library.value, form.value.playlistId))
  const busy = computed(() => !loaded.value || requestBusy.value || !!task.value)
  const scanning = computed(() => refreshing.value || state.value.status === 'scanning')
  const importing = computed(() => state.value.status === 'importing')
  const saveHint = computed(() => {
    if (busy.value || importing.value) return t('settings.autoImport.busy')
    if (!dirty.value) return t('settings.autoImport.unchanged')
    if (!form.value.enabled) return ''
    if (scanning.value) return t('settings.autoImport.busy')
    if (!form.value.folder) return t('settings.autoImport.needFolder')
    if (!playlist.value) return t('settings.autoImport.needPlaylist')
    return ''
  })
  const refreshHint = computed(() => {
    if (busy.value || scanning.value || importing.value) return t('settings.autoImport.busy')
    if (dirty.value) return t('settings.autoImport.saveFirst')
    return ''
  })

  function reset() {
    draft.value = undefined
    error.value = ''
  }

  // A library switch invalidates both the destination and the unsaved folder.
  watch(
    loaded,
    (ready) => {
      if (!ready) reset()
    },
    { flush: 'sync' }
  )

  function update(patch: Partial<AutoImportConfig>) {
    if (busy.value) return
    error.value = ''
    const saved = state.value.config
    const next = { ...(patch.enabled === false ? saved : form.value), ...patch }
    draft.value = (Object.keys(saved) as (keyof AutoImportConfig)[]).some(
      (key) => saved[key] !== next[key]
    )
      ? next
      : undefined
  }

  async function choose(kind: 'folder' | 'playlist') {
    if (busy.value) return
    error.value = ''
    task.value = kind
    const libraryId = tree().uuid
    let patch: Partial<AutoImportConfig> | undefined
    try {
      if (kind === 'folder') {
        const paths: unknown = await window.electron.ipcRenderer.invoke(
          'select-folder',
          false,
          form.value.folder
        )
        if (Array.isArray(paths) && typeof paths[0] === 'string' && paths[0].trim()) {
          patch = { folder: paths[0] }
        }
      } else {
        if (!library.value) {
          error.value = 'settings.autoImport.libraryMissing'
          return
        }
        const choice = await selectSongList({
          libraryName: 'FilterLibrary',
          actionMode: 'copy',
          dialogTitle: t('settings.autoImport.choosePlaylist'),
          confirmLabel: t('library.selectPlaylist')
        })
        if (choice !== 'cancel') {
          if (!playlistPath(library.value, choice.uuid)) {
            error.value = 'settings.autoImport.needPlaylist'
            return
          }
          patch = { playlistId: choice.uuid }
        }
      }
    } catch {
      error.value = 'settings.autoImport.chooseFailed'
    } finally {
      task.value = ''
    }
    if (patch && tree().uuid === libraryId) update(patch)
  }

  async function save() {
    if (saveHint.value) return
    task.value = 'save'
    try {
      if (await configure({ ...form.value })) reset()
    } finally {
      task.value = ''
    }
  }

  async function rescan() {
    if ((!state.value.config.enabled && state.value.status !== 'failed') || refreshHint.value)
      return
    refreshing.value = true
    try {
      await refresh()
    } finally {
      refreshing.value = false
    }
  }

  async function beforeLeave() {
    if (task.value) return false
    if (!dirty.value) return true
    return (
      (await confirm({
        title: t('settings.autoImport.unsaved'),
        content: [t('settings.autoImport.discardQuestion')],
        confirmText: t('settings.autoImport.discard'),
        cancelText: t('settings.autoImport.keepEditing'),
        confirmOnEnter: false
      })) === 'confirm'
    )
  }

  return {
    state,
    loaded,
    form,
    dirty,
    task,
    refreshing,
    busy,
    playlist,
    saveHint,
    refreshHint,
    error,
    beforeLeave,
    update,
    reset,
    choose,
    save,
    rescan,
    openReview
  }
}
