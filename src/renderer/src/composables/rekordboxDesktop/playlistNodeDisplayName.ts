import type { IPioneerPlaylistTreeNode } from '../../../../types/globals'
import { t } from '@renderer/utils/translate'

const playHistoryNoticeKey = (name: string) => {
  if (name === 'reading') return 'playHistory.reading'
  if (name === 'unavailable') return 'playHistory.unavailable'
  return 'playHistory.empty'
}

// “全部曲目”节点由主进程用固定名称生成，展示时按当前语言替换
export const getPlaylistNodeDisplayName = (
  node:
    | (Pick<IPioneerPlaylistTreeNode, 'name' | 'isAllTracks' | 'isHistory' | 'isFolder'> & {
        isPlayHistoryNotice?: boolean
      })
    | null
    | undefined
): string => {
  if (!node) return ''
  if (node.isPlayHistoryNotice) return t(playHistoryNoticeKey(node.name))
  if (node.isAllTracks) return t('pioneer.allTracks')
  if (node.isHistory) {
    if (node.isFolder) return t('pioneer.history')
    return node.name || t('pioneer.unnamedHistory')
  }
  return node.name || ''
}
