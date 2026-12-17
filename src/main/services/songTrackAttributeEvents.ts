import { EventEmitter } from 'node:events'
import type { PioneerUsbEditScope } from '../../shared/pioneerUsbEditing'
import { isValidTrackColorId, isValidTrackRating } from '../../shared/trackAttributes'

export type SongTrackAttributeUpdateItem = {
  filePath: string
  rating?: number
  colorId?: number
  colorName?: string
  usbScope?: PioneerUsbEditScope
}

export type SongTrackAttributesUpdatedPayload = {
  updates: SongTrackAttributeUpdateItem[]
}

export const songTrackAttributeEvents = new EventEmitter()

export const emitSongTrackAttributesUpdated = (
  items: readonly Partial<SongTrackAttributeUpdateItem>[] | null | undefined
) => {
  if (!Array.isArray(items) || items.length === 0) return
  const updates: SongTrackAttributeUpdateItem[] = []
  for (const item of items) {
    const filePath = typeof item?.filePath === 'string' ? item.filePath.trim() : ''
    if (!filePath) continue
    const hasRating = isValidTrackRating(item?.rating)
    const hasColor = isValidTrackColorId(item?.colorId)
    if (!hasRating && !hasColor) continue
    updates.push({
      filePath,
      ...(hasRating ? { rating: item!.rating } : {}),
      ...(hasColor ? { colorId: item!.colorId } : {}),
      ...(typeof item?.colorName === 'string' ? { colorName: item.colorName } : {}),
      ...(item?.usbScope ? { usbScope: item.usbScope } : {})
    })
  }
  if (!updates.length) return
  songTrackAttributeEvents.emit('track-attributes-updated', {
    updates
  } satisfies SongTrackAttributesUpdatedPayload)
}
