import type { IPioneerPlaylistTreeNode } from '../../../types/globals'
import type { PioneerHistorySession } from './types'
import { PIONEER_HISTORY_ROOT_ID } from '../../../shared/pioneerUsbHistory'

export function addPioneerHistoryToTree(
  nodes: IPioneerPlaylistTreeNode[],
  sessions: PioneerHistorySession[]
): IPioneerPlaylistTreeNode[] {
  const children = sessions
    .filter(({ id }) => Number.isInteger(id) && id > 0 && id <= 0xffffffff)
    .map(({ id, name }, order) => ({
      id: PIONEER_HISTORY_ROOT_ID + id,
      parentId: PIONEER_HISTORY_ROOT_ID,
      name: name.trim(),
      isFolder: false,
      isHistory: true,
      order,
      sortOrder: order
    }))
  if (!children.length) return nodes
  const history: IPioneerPlaylistTreeNode = {
    id: PIONEER_HISTORY_ROOT_ID,
    parentId: 0,
    name: 'History',
    isFolder: true,
    isHistory: true,
    order: 0,
    sortOrder: 0,
    children
  }
  return nodes[0]?.isAllTracks ? [nodes[0], history, ...nodes.slice(1)] : [history, ...nodes]
}
