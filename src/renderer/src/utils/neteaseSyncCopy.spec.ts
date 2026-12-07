// Run: pnpm exec vitest run src/renderer/src/utils/neteaseSyncCopy.spec.ts
import { describe, expect, it } from 'vitest'
import zh from '../i18n/locales/zh-CN/netease.json'
import en from '../i18n/locales/en-US/netease.json'
import { describeNeteaseSkipDialog, neteaseUnreadableHintKey } from './neteaseSyncCopy'

const zhNetease = zh.netease
const enNetease = en.netease

const COPYRIGHT_HOVER =
  '该资源暂时无法播放，努力争取版权中。专辑入口和上次同步到的内容还在，本地已有的文件不受影响。'
const COPYRIGHT_DIALOG =
  '有 {count} 张专辑暂时无法在网易云在线播放，官方说明是「该资源暂时无法播放，努力争取版权中」。'
const UNKNOWN_ALBUM_HOVER =
  '这张专辑这次没能更新曲目，是因为网易云没有返回可用的曲目信息，可能是这张专辑的数据有些异常，或接口暂时不可用。上次同步到的内容还在。稍后再同步一次就可以了。'

describe('网易云跳过文案', () => {
  it('悬停按歌单、未知专辑失败和版权不可播分开，对话框不提示设为公开', () => {
    expect(neteaseUnreadableHintKey('playlist')).toBe('netease.unreadablePlaylistHint')
    expect(neteaseUnreadableHintKey('liked')).toBe('netease.unreadablePlaylistHint')
    expect(neteaseUnreadableHintKey(undefined)).toBe('netease.unreadablePlaylistHint')
    expect(neteaseUnreadableHintKey('album')).toBe('netease.unreadableAlbumHint')
    expect(neteaseUnreadableHintKey('album', 'unreadable')).toBe('netease.unreadableAlbumHint')
    expect(neteaseUnreadableHintKey('album', 'copyright')).toBe('netease.copyrightAlbumHint')
    expect(neteaseUnreadableHintKey('playlist', 'copyright')).toBe('netease.copyrightAlbumHint')

    expect(zhNetease.unreadablePlaylistHint).toBe(
      '这张歌单这次看不到最新曲目，是因为当前账号没有读取权限，多半是被设成了隐私。上次同步到的内容还在。如果是你的歌单，可以在网易云设为公开后再同步一次。'
    )
    expect(zhNetease.unreadableAlbumHint).toBe(UNKNOWN_ALBUM_HOVER)
    expect(zhNetease.copyrightAlbumHint).toBe(COPYRIGHT_HOVER)
    expect(zhNetease.syncPartialCopyrightAlbums).toBe(COPYRIGHT_DIALOG)
    expect(zhNetease.syncPartialTitle).toBe('同步完成，有几项先跳过了')
    expect(zhNetease.syncPartialKept).toBe('它们还保留着上次同步的内容，其他列表不受影响。')
    expect(zhNetease.syncPartialPlaylists).not.toContain('设为公开')
    expect(zhNetease.syncPartialAlbums).not.toContain('设为公开')
    expect(zhNetease.syncPartialCopyrightAlbums).not.toContain('设为公开')
    expect(zhNetease.syncPartialCopyrightAlbums).not.toContain('稍后再同步')
    expect(zhNetease.copyrightAlbumHint).not.toContain('稍后再同步')
    expect(zhNetease.copyrightAlbumHint).not.toContain('设为公开')
    expect(zhNetease.syncPartialKept).not.toContain('设为公开')
    expect(zhNetease.unreadableAlbumHint).not.toContain('设为公开')
    expect(enNetease.unreadablePlaylistHint.length).toBeGreaterThan(0)
    expect(enNetease.unreadableAlbumHint.length).toBeGreaterThan(0)
    expect(enNetease.copyrightAlbumHint).toMatch(/copyright/i)
    expect(enNetease.copyrightAlbumHint).toMatch(/local files/i)
    expect(enNetease.copyrightAlbumHint).not.toMatch(/sync again/i)
    expect(enNetease.syncPartialCopyrightAlbums).toContain('{count}')
    expect(enNetease.syncPartialCopyrightAlbums).toMatch(/copyright/i)
    expect(enNetease.syncPartialCopyrightAlbums).not.toMatch(/sync again/i)
    expect(enNetease.syncPartialCopyrightAlbums).not.toMatch(/make it public/i)
    expect(Object.keys(zhNetease).sort()).toEqual(Object.keys(enNetease).sort())
  })

  it('汇总说明按跳过项的类型各写一句，版权专辑带上张数', () => {
    const playlists = describeNeteaseSkipDialog([
      { title: '私密歌单', reason: 'playlist' },
      { title: '  ', reason: 'playlist' }
    ])
    expect(playlists.sentences).toEqual([{ key: 'netease.syncPartialPlaylists' }])
    expect(playlists.names).toEqual(['私密歌单'])
    expect(playlists.titleKey).toBe('netease.syncPartialTitle')
    expect(playlists.closingKey).toBe('netease.syncPartialKept')

    const albums = describeNeteaseSkipDialog([
      { title: 'Deep Tech Selections, Vol. 14 — Various Artists', reason: 'album' }
    ])
    expect(albums.sentences).toEqual([{ key: 'netease.syncPartialAlbums' }])
    expect(albums.names).toEqual(['Deep Tech Selections, Vol. 14 — Various Artists'])

    const copyright = describeNeteaseSkipDialog([
      { title: 'Deep Tech Selections, Vol. 14 — Various Artists', reason: 'copyright' },
      { title: '另一张', reason: 'copyright' }
    ])
    expect(copyright.sentences).toEqual([
      { key: 'netease.syncPartialCopyrightAlbums', params: { count: 2 } }
    ])
    expect(copyright.names).toEqual(['Deep Tech Selections, Vol. 14 — Various Artists', '另一张'])

    const mixed = describeNeteaseSkipDialog([
      { title: '私密歌单', reason: 'playlist' },
      { title: 'Deep Tech', reason: 'copyright' },
      { title: '没返回曲目的专辑', reason: 'album' }
    ])
    expect(mixed.sentences.map((sentence) => sentence.key)).toEqual([
      'netease.syncPartialPlaylists',
      'netease.syncPartialCopyrightAlbums',
      'netease.syncPartialAlbums'
    ])
    expect(mixed.sentences[1]).toEqual({
      key: 'netease.syncPartialCopyrightAlbums',
      params: { count: 1 }
    })
    expect(mixed.names).toEqual(['私密歌单', 'Deep Tech', '没返回曲目的专辑'])
  })
})
