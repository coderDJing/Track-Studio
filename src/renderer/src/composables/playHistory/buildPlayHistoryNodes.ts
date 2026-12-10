import type { IPioneerPlaylistTreeNode } from '../../../../types/globals'
import {
  assignPlayHistoryNodeIds,
  PLAY_HISTORY_NOTICE_OFFSET,
  PLAY_HISTORY_ROOT_ID
} from '@shared/playHistory'

export type PlayHistoryTreeSession = {
  key: string
  name: string
  playedOn: string | null
  trackCount?: number
}

const folder = (children: IPioneerPlaylistTreeNode[]): IPioneerPlaylistTreeNode => ({
  id: PLAY_HISTORY_ROOT_ID,
  parentId: 0,
  name: 'History',
  isFolder: true,
  isHistory: true,
  isPlayHistory: true,
  readOnly: true,
  order: -1,
  sortOrder: -1,
  children
})

const notice = (status: 'reading' | 'empty' | 'unavailable'): IPioneerPlaylistTreeNode => ({
  id: PLAY_HISTORY_ROOT_ID + PLAY_HISTORY_NOTICE_OFFSET,
  parentId: PLAY_HISTORY_ROOT_ID,
  name: status,
  isFolder: false,
  isHistory: true,
  isPlayHistory: true,
  isPlayHistoryNotice: true,
  readOnly: true,
  order: 0,
  sortOrder: 0
})

export const buildPlayHistoryNodes = (
  status: 'reading' | 'empty' | 'unavailable' | 'ready',
  sessions: PlayHistoryTreeSession[],
  reservedIds: number[]
) => {
  if (!sessions.length) {
    const child = notice(status === 'ready' ? 'empty' : status === 'reading' ? 'reading' : status)
    return {
      nodes: [folder([child])],
      entries: [{ node: child }]
    }
  }
  const ids = assignPlayHistoryNodeIds(
    sessions.map((session) => session.key),
    reservedIds
  )
  const children = sessions.map((session, order) => {
    const node: IPioneerPlaylistTreeNode = {
      id: ids.get(session.key) || PLAY_HISTORY_ROOT_ID + order + 1,
      parentId: PLAY_HISTORY_ROOT_ID,
      externalId: session.key,
      name: session.name.trim() || session.playedOn || '',
      historyTrackCount: session.trackCount,
      isFolder: false,
      isHistory: true,
      isPlayHistory: true,
      readOnly: true,
      order,
      sortOrder: order
    }
    return node
  })
  return {
    nodes: [folder(children)],
    entries: children.map((node) => ({ node, sessionKey: node.externalId }))
  }
}
