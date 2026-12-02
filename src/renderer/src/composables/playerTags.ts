import { ref } from 'vue'
import type {
  PlayerTag,
  PlayerTagEdit,
  PlayerTagSelection,
  PlayerTagTarget,
  PlayerTagView
} from '@shared/playerTags'

export const playerTagCatalog = ref<PlayerTag[]>([])
export const playerTagGroups = ref<string[]>([])
export const tagRevision = ref(0)
export const tagColumnRevision = ref(0)
export const tagPanelOpen = ref(false)
export function showTagPanel(open: boolean) {
  tagPanelOpen.value = open
}
export const tagDialog = ref(false)
export const bindingTag = ref('')
export const tagError = ref('')
export const tagBusy = ref(false)
const ipc = () => window.electron.ipcRenderer

export async function readPlayerTags(filePath?: string): Promise<PlayerTagView> {
  const view: PlayerTagView = await ipc().invoke('song:my-tags-view', filePath)
  playerTagCatalog.value = view.tags
  playerTagGroups.value = view.groups
  return view
}
export function reportTagError(e: unknown) {
  tagError.value = String(e instanceof Error ? e.message : e).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    ''
  )
}
export async function runTagAction(action: () => Promise<void>) {
  if (tagBusy.value) return
  tagBusy.value = true
  tagError.value = ''
  try {
    await action()
  } catch (e) {
    reportTagError(e)
  } finally {
    tagBusy.value = false
  }
}
export function readTagSelection(paths: string[]): Promise<PlayerTagSelection> {
  return ipc().invoke('song:my-tags-selection', paths)
}
export async function setTagSelection(
  targets: PlayerTagTarget[],
  id: string,
  enabled?: boolean
): Promise<PlayerTagSelection> {
  const result: PlayerTagSelection = await ipc().invoke('song:my-tags-set', targets, id, enabled)
  tagColumnRevision.value++
  return result
}
export async function editTag(edit: PlayerTagEdit) {
  await ipc().invoke('song:my-tags-edit', edit)
  await readPlayerTags()
  tagRevision.value++
}
export async function openPlayerTags() {
  if (tagBusy.value) return
  tagDialog.value = true
  bindingTag.value = ''
  await runTagAction(async () => {
    await readPlayerTags()
  })
}

export async function importTags() {
  await ipc().invoke('rekordbox-desktop-library:import-my-tags')
  await readPlayerTags()
  tagRevision.value++
}
