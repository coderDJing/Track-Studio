import { recordTrackedCueEdit } from '../setLibrarySync/trackedCues'
import { EventEmitter } from 'node:events'
import type { ISongMemoryCue } from '../../types/globals'
import { normalizeSongMemoryCues } from '../../shared/memoryCues'

type SongMemoryCuesUpdatedPayload = {
  usbScope?: import('../../shared/pioneerUsbEditing').PioneerUsbEditScope
  setItemId?: string
  filePath: string
  memoryCues: ISongMemoryCue[]
}

export const songMemoryCueEvents = new EventEmitter()

export const emitSongMemoryCuesUpdated = (
  payload: Partial<SongMemoryCuesUpdatedPayload> | null | undefined
) => {
  const filePath = typeof payload?.filePath === 'string' ? payload.filePath.trim() : ''
  if (!filePath) return
  if (!payload?.setItemId)
    recordTrackedCueEdit(filePath, { memoryCues: normalizeSongMemoryCues(payload?.memoryCues) })
  songMemoryCueEvents.emit('memory-cues-updated', {
    filePath,
    ...(payload?.setItemId ? { setItemId: payload.setItemId } : {}),
    ...(payload?.usbScope ? { usbScope: payload.usbScope } : {}),
    memoryCues: normalizeSongMemoryCues(payload?.memoryCues)
  } satisfies SongMemoryCuesUpdatedPayload)
}
