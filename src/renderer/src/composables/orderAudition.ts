import { nextTick, onScopeDispose } from 'vue'
import { beginHorizontalBrowseDeckInteraction } from './horizontalBrowse/horizontalBrowseInteractionTimeline'
import emitter from '@renderer/utils/mitt'
import type { ISongInfo } from 'src/types/globals'

let switchMode: (() => Promise<boolean>) | undefined
let ready: Promise<unknown> | undefined

export function registerOrderAudition(open: () => Promise<boolean>) {
  switchMode = open
  onScopeDispose(() => {
    if (switchMode === open) switchMode = undefined
  })
}
export function registerDeckReset(reset: Promise<unknown>) {
  ready = reset
  onScopeDispose(() => {
    if (ready === reset) ready = undefined
  })
}

export async function auditionOrderPair(
  uuid: string,
  pair: ISongInfo[],
  stillActive: () => boolean
) {
  if (pair.length !== 2 || !(await switchMode?.())) return false
  await nextTick()
  const reset = ready
  if (!reset) return false
  await reset
  await nextTick()
  if (!stillActive() || reset !== ready) return false
  for (const [i, deck] of (['top', 'bottom'] as const).entries()) {
    const song = { ...pair[i] }
    beginHorizontalBrowseDeckInteraction(deck, song.filePath)
    emitter.emit('horizontalBrowse/load-song', {
      deck,
      sourceSongListUUID: uuid,
      sourceSongListData: pair,
      song
    })
  }
  return true
}
