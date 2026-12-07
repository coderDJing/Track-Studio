import type { IPioneerPlaylistTreeNode } from '../../../../types/globals'

type CatalogEntry = {
  sourceCacheKey: string
  node: IPioneerPlaylistTreeNode
  sessionKey?: string
}

const catalog = new Map<number, CatalogEntry>()
const listeners = new Set<() => void>()

export const replacePlayHistoryCatalog = (
  sourceCacheKey: string,
  entries: Array<{ node: IPioneerPlaylistTreeNode; sessionKey?: string }>
) => {
  for (const [id, entry] of catalog) {
    if (entry.sourceCacheKey === sourceCacheKey) catalog.delete(id)
  }
  for (const entry of entries) {
    catalog.set(entry.node.id, {
      sourceCacheKey,
      node: entry.node,
      sessionKey: entry.sessionKey
    })
  }
  for (const listener of listeners) listener()
}

export const reservedPlayHistoryNodeIds = (exceptSourceCacheKey: string) => {
  const ids: number[] = []
  for (const [id, entry] of catalog) {
    if (entry.sourceCacheKey !== exceptSourceCacheKey && entry.sessionKey) ids.push(id)
  }
  return ids
}

export const findPlayHistoryNode = (sourceCacheKey: string, playlistId: number) => {
  const entry = catalog.get(playlistId)
  if (!entry || entry.sourceCacheKey !== sourceCacheKey) return null
  return entry.node
}

export const playHistorySessionKeyFor = (sourceCacheKey: string, playlistId: number) => {
  const entry = catalog.get(playlistId)
  if (!entry || entry.sourceCacheKey !== sourceCacheKey) return ''
  return entry.sessionKey || ''
}

export const onPlayHistoryCatalogChange = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
