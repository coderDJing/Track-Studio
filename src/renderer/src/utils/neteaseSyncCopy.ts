export type NeteaseSkipReason = 'playlist' | 'album'

export type NeteaseSkippedItem = {
  title?: string
  reason?: string
}

const PLAYLIST_HINT = 'netease.unreadablePlaylistHint'
const ALBUM_HINT = 'netease.unreadableAlbumHint'

/** 左侧徽标悬停：专辑和歌单不是同一句。缺省按歌单，避免专辑文案套到歌单上。 */
export function neteaseUnreadableHintKey(kind: string | undefined | null): string {
  return kind === 'album' ? ALBUM_HINT : PLAYLIST_HINT
}

/**
 * 手动同步结束后的汇总。只描述原因并列出名字，不提示「设为公开」——那句只留在歌单悬停里。
 * 自动/后台同步不要调用它。
 */
export function describeNeteaseSkipDialog(skipped: NeteaseSkippedItem[]): {
  titleKey: 'netease.syncPartialTitle'
  explanationKey:
    'netease.syncPartialPlaylists' | 'netease.syncPartialAlbums' | 'netease.syncPartialMixed'
  names: string[]
  closingKey: 'netease.syncPartialKept'
} {
  const names = skipped.map((item) => String(item.title || '').trim()).filter(Boolean)
  const hasAlbum = skipped.some((item) => item.reason === 'album')
  const hasPlaylist = skipped.some((item) => item.reason !== 'album')
  const explanationKey =
    hasAlbum && hasPlaylist
      ? 'netease.syncPartialMixed'
      : hasAlbum
        ? 'netease.syncPartialAlbums'
        : 'netease.syncPartialPlaylists'
  return {
    titleKey: 'netease.syncPartialTitle',
    explanationKey,
    names,
    closingKey: 'netease.syncPartialKept'
  }
}
