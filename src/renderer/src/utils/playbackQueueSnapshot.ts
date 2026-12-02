import { toRaw } from 'vue'
import type { ISongInfo } from 'src/types/globals'

// Mode switches copy the rows. Keep copies linked to the audition they came from,
// including snapshots taken just before another batch opens with the same first file.
const origins = new WeakMap<ISongInfo[], { detached: boolean }>()
const fixedAuditionOrders = new WeakSet<ISongInfo[]>()

function origin(queue: ISongInfo[]) {
  const raw = toRaw(queue)
  let value = origins.get(raw)
  if (!value) {
    value = { detached: false }
    origins.set(raw, value)
  }
  return value
}

export function detachAuditionQueue(queue: ISongInfo[]) {
  origin(queue).detached = true
}

export function isDetachedAuditionQueue(queue: ISongInfo[]) {
  return origins.get(toRaw(queue))?.detached === true
}

// A filtered or reordered queue keeps its selection even if later removals make the lists equal.
export function followsAuditionOrder(queue: ISongInfo[], sameOrder: boolean) {
  const raw = toRaw(queue)
  if (!sameOrder) fixedAuditionOrders.add(raw)
  return !fixedAuditionOrders.has(raw) && !isDetachedAuditionQueue(queue)
}

export function createAuditionViewQueue(rows: ISongInfo[], fixedOrder: boolean) {
  const queue = [...rows]
  if (fixedOrder) fixedAuditionOrders.add(queue)
  return queue
}

export function retainQueueOrigin(source: ISongInfo[], next: ISongInfo[]) {
  origins.set(toRaw(next), origin(source))
  if (fixedAuditionOrders.has(toRaw(source))) fixedAuditionOrders.add(toRaw(next))
  return next
}

export function clonePlaybackQueue(songs: ISongInfo[] | undefined): ISongInfo[] {
  return Array.isArray(songs)
    ? retainQueueOrigin(
        songs,
        songs.map((song) => ({ ...song }))
      )
    : []
}
