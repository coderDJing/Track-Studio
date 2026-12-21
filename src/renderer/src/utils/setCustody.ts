import { chooseSetCueSongs } from '@renderer/utils/setCueSelection'
import emitter from './mitt'
import { toIpcCloneablePayload } from './ipcCloneablePayload'
import { t } from './translate'
import type { SetCustodyAppendPayload } from '@shared/setCustody'

export async function appendExternalSongsToSet(
  payload: SetCustodyAppendPayload,
  cuesChosen = false
) {
  if (!cuesChosen) {
    const songs = await chooseSetCueSongs(payload.items.map((item) => item.song))
    if (!songs) return []
    payload = {
      ...payload,
      items: payload.items.map((item, index) => ({ ...item, song: songs[index] }))
    }
  }
  const inserted = (await window.electron.ipcRenderer.invoke(
    'setList:append-custody-items',
    toIpcCloneablePayload(payload)
  )) as Array<{ id?: string }> | undefined
  emitter.emit('playlistContentChanged', { uuids: [payload.playlistUuid] })
  emitter.emit('setList/itemsChanged', { uuids: [payload.playlistUuid] })
  emitter.emit('songsArea/clipboardHint', { message: t('library.addToSet') })
  return Array.isArray(inserted) ? inserted : []
}
