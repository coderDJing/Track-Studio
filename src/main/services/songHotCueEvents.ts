import { recordTrackedCueEdit } from '../setLibrarySync/trackedCues'
import { EventEmitter } from 'node:events'
import type { ISongHotCue } from '../../types/globals'
import { normalizeSongHotCues } from '../../shared/hotCues'

type SongHotCuesUpdatedPayload = {
  usbScope?: import('../../shared/pioneerUsbEditing').PioneerUsbEditScope
  setItemId?: string
  filePath: string
  hotCues: ISongHotCue[]
}

export const songHotCueEvents = new EventEmitter()

export const emitSongHotCuesUpdated = (
  payload: Partial<SongHotCuesUpdatedPayload> | null | undefined,
  slot?: number
) => {
  const filePath = typeof payload?.filePath === 'string' ? payload.filePath.trim() : ''
  if (!filePath) return
  if (!payload?.setItemId)
    recordTrackedCueEdit(filePath, { hotCues: normalizeSongHotCues(payload?.hotCues) }, slot)
  songHotCueEvents.emit('hot-cues-updated', {
    filePath,
    ...(payload?.setItemId ? { setItemId: payload.setItemId } : {}),
    ...(payload?.usbScope ? { usbScope: payload.usbScope } : {}),
    hotCues: normalizeSongHotCues(payload?.hotCues)
  } satisfies SongHotCuesUpdatedPayload)
}
