export type NeteaseSkipReason = 'playlist' | 'album' | 'copyright'

export type NeteaseSkippedItem = {
  title?: string
  reason?: string
}

export type NeteaseSkipSentence = {
  key:
    | 'netease.syncPartialPlaylists'
    | 'netease.syncPartialCopyrightAlbums'
    | 'netease.syncPartialAlbums'
  params?: { count: number }
}

const PLAYLIST_HINT = 'netease.unreadablePlaylistHint'
const ALBUM_HINT = 'netease.unreadableAlbumHint'
const COPYRIGHT_HINT = 'netease.copyrightAlbumHint'

/**
 * 左侧徽标悬停。
 * copyright 只用官方在线播放文案；专辑拉曲目失败仍用原来的未知原因；歌单隐私文案不变。
 */
export function neteaseUnreadableHintKey(
  kind: string | undefined | null,
  syncState?: string | null
): string {
  if (syncState === 'copyright') return COPYRIGHT_HINT
  return kind === 'album' ? ALBUM_HINT : PLAYLIST_HINT
}

/**
 * 手动同步结束后的汇总。每种原因各一句，再列名字，最后是保留内容的那句。
 * 不提示「设为公开」，也不对版权专辑说「稍后再同步一次」。
 * 自动/后台同步不要调用它。
 *
 * 句子顺序：隐私歌单、版权专辑、未知的专辑拉取失败。
 */
export function describeNeteaseSkipDialog(skipped: NeteaseSkippedItem[]): {
  titleKey: 'netease.syncPartialTitle'
  sentences: NeteaseSkipSentence[]
  names: string[]
  closingKey: 'netease.syncPartialKept'
} {
  const names = skipped.map((item) => String(item.title || '').trim()).filter(Boolean)
  const playlistCount = skipped.filter(
    (item) => item.reason !== 'album' && item.reason !== 'copyright'
  ).length
  const copyrightCount = skipped.filter((item) => item.reason === 'copyright').length
  const albumCount = skipped.filter((item) => item.reason === 'album').length
  const sentences: NeteaseSkipSentence[] = []
  if (playlistCount > 0) sentences.push({ key: 'netease.syncPartialPlaylists' })
  if (copyrightCount > 0) {
    sentences.push({
      key: 'netease.syncPartialCopyrightAlbums',
      params: { count: copyrightCount }
    })
  }
  if (albumCount > 0) sentences.push({ key: 'netease.syncPartialAlbums' })
  return {
    titleKey: 'netease.syncPartialTitle',
    sentences,
    names,
    closingKey: 'netease.syncPartialKept'
  }
}
