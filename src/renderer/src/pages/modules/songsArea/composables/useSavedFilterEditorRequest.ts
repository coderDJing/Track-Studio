import { inject, provide, shallowRef, type InjectionKey } from 'vue'
import type { SavedFilterLibrary, SavedSongFilter } from '@renderer/stores/savedSongFilters'

export type SavedFilterEditorRequest = { anchor: HTMLElement | null } & (
  | {
      kind: 'create'
      sourceLibrary: SavedFilterLibrary
      sourceKey?: string
      onCreated: (entry: SavedSongFilter) => void
    }
  | { kind: 'edit'; entryId: string; revealMissing?: boolean }
)

const openEditorKey: InjectionKey<(request: SavedFilterEditorRequest) => void> =
  Symbol('saved-filter-editor')

export function provideSavedFilterEditor() {
  const request = shallowRef<SavedFilterEditorRequest>()
  provide(openEditorKey, (next) => {
    if (!request.value) request.value = next
  })
  return request
}

export function useOpenSavedFilterEditor() {
  const openEditor = inject(openEditorKey)
  if (!openEditor) throw new Error('Smart playlist editor has no host')
  return openEditor
}
