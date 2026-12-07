// Run: pnpm exec vitest run src/main/netease/catalogSync.diag.spec.ts
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NeteaseApiError } from './errors'

const log = vi.hoisted(() => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn()
}))

const client = vi.hoisted(() => ({
  hasCookie: vi.fn(() => true),
  fetchAccount: vi.fn(),
  listPlaylists: vi.fn(),
  listAlbums: vi.fn(),
  playlistTrackIds: vi.fn(),
  albumTrackIds: vi.fn(),
  songDetails: vi.fn()
}))

const dbHolder = vi.hoisted(() => ({
  current: null as { close: () => void } | null
}))

vi.mock('../log', () => ({ log }))
vi.mock('./client', () => ({ neteaseClient: client }))
vi.mock('./paths', () => ({ ensureNeteaseDirs: vi.fn(async () => undefined) }))
vi.mock('./library', () => ({
  getListRoot: () => 'root',
  requireDb: () => {
    if (!dbHolder.current) throw new Error('测试库未准备好')
    return dbHolder.current
  }
}))
vi.mock('./session', () => ({ getLoggedInUserId: () => '123' }))

import { syncCatalog } from './catalogSync'
import { applyNeteaseSchema } from './schema'

const ALBUM_TITLE = 'Deep Tech Selections, Vol. 14 — Various Artists'

const account = {
  userId: '123',
  nickname: 'fixture',
  avatarUrl: '',
  vipType: 0
}

const liked = {
  playlistId: '1',
  kind: 'liked' as const,
  title: '我喜欢的音乐',
  coverUrl: '',
  trackCount: 1
}

const hidden = {
  playlistId: '22',
  kind: 'created' as const,
  title: '私密歌单',
  coverUrl: '',
  trackCount: 5
}

const album = {
  playlistId: '382082218',
  kind: 'album' as const,
  title: ALBUM_TITLE,
  coverUrl: '',
  trackCount: 20
}

const infoLines = (): string[] => log.info.mock.calls.map((call) => String(call[0]))
const warnLines = (): string[] => log.warn.mock.calls.map((call) => String(call[0]))

const lineMatching = (lines: string[], needle: string): string => {
  const line = lines.find((text) => text.includes(needle))
  expect(line, `缺少包含「${needle}」的日志`).toBeTruthy()
  return line || ''
}

describe('网易云同步诊断日志', () => {
  let db: InstanceType<typeof Database> | null = null

  beforeEach(() => {
    log.info.mockReset()
    log.warn.mockReset()
    client.fetchAccount.mockReset()
    client.listPlaylists.mockReset()
    client.listAlbums.mockReset()
    client.playlistTrackIds.mockReset()
    client.albumTrackIds.mockReset()
    client.songDetails.mockReset()
    client.fetchAccount.mockResolvedValue(account)
    client.songDetails.mockResolvedValue(new Map())
    db?.close()
    db = new Database(':memory:')
    applyNeteaseSchema(db)
    dbHolder.current = db
  })

  afterEach(() => {
    db?.close()
    dbHolder.current = null
  })

  it('跳过不可读歌单时，逐条日志和两次汇总都带上 title/id/kind', async () => {
    client.listPlaylists.mockResolvedValue([liked, hidden])
    client.listAlbums.mockResolvedValue([album])
    client.playlistTrackIds.mockImplementation(async (id: string) => {
      if (id === '1') return ['7']
      if (id === '22') throw new NeteaseApiError('歌单不存在', 200, 404)
      throw new Error(`意外的歌单 ${id}`)
    })
    client.albumTrackIds.mockRejectedValue(new NeteaseApiError('无权限', 200, 401))

    const result = await syncCatalog()

    expect(result.skipped).toEqual([
      { playlistId: '22', title: '私密歌单', reason: 'playlist' },
      { playlistId: '382082218', title: ALBUM_TITLE, reason: 'album' }
    ])
    expect(result.playlistCount).toBe(3)
    expect(result.trackCount).toBe(1)

    const hiddenLine = lineMatching(warnLines(), 'id=22')
    expect(hiddenLine).toContain('歌单不可读取')
    expect(hiddenLine).toContain('title=「私密歌单」')
    expect(hiddenLine).toContain('kind=created')
    expect(hiddenLine).toContain('serverCount=5')
    expect(hiddenLine).toContain('status=200')
    expect(hiddenLine).toContain('code=404')
    expect(hiddenLine).toContain('结果=跳过')
    expect(hiddenLine).toContain('保留上次的曲目关系')

    const albumLine = lineMatching(warnLines(), 'id=382082218')
    expect(albumLine).toContain('歌单不可读取')
    expect(albumLine).toContain(`title=「${ALBUM_TITLE}」`)
    expect(albumLine).toContain('kind=album')
    expect(albumLine).toContain('serverCount=20')
    expect(albumLine).toContain('status=200')
    expect(albumLine).toContain('code=401')
    expect(albumLine).toContain('分类=unreadable-unknown')
    expect(albumLine).not.toContain('copyright-unplayable')

    const skippedText = `id=22 kind=created title=「私密歌单」 分类=playlist-unreadable；id=382082218 kind=album title=「${ALBUM_TITLE}」 分类=unreadable-unknown`
    const detail = lineMatching(infoLines(), '明细拉取完成')
    expect(detail).toContain('成功=1')
    expect(detail).toContain('跳过=2')
    expect(detail).toContain('曲目=1')
    expect(detail).toContain(`跳过项=${skippedText}`)

    const done = lineMatching(infoLines(), '同步完成')
    expect(done).toContain('userId=123')
    expect(done).toContain('歌单=3')
    expect(done).toContain('曲目=1')
    expect(done).toContain('不可读=2')
    expect(done).toContain(`跳过项=${skippedText}`)

    if (!db) throw new Error('测试库未准备好')
    const rows = db
      .prepare(
        `SELECT playlist_id, sync_state, track_count FROM netease_playlist ORDER BY sort_index`
      )
      .all() as Array<{ playlist_id: string; sync_state: string; track_count: number }>
    expect(rows).toEqual([
      { playlist_id: '1', sync_state: 'ok', track_count: 1 },
      { playlist_id: '22', sync_state: 'unreadable', track_count: 0 },
      { playlist_id: '382082218', sync_state: 'unreadable', track_count: 0 }
    ])
  })

  it('没有跳过项时汇总写明跳过项=(无)，并保留原有计数', async () => {
    client.listPlaylists.mockResolvedValue([liked])
    client.listAlbums.mockResolvedValue([])
    client.playlistTrackIds.mockResolvedValue(['7'])

    const result = await syncCatalog()
    expect(result.skipped).toEqual([])
    expect(result.trackCount).toBe(1)

    const detail = lineMatching(infoLines(), '明细拉取完成')
    expect(detail).toContain('成功=1')
    expect(detail).toContain('跳过=0')
    expect(detail).toContain('曲目=1')
    expect(detail).toContain('跳过项=(无)')

    const done = lineMatching(infoLines(), '同步完成')
    expect(done).toContain('歌单=1')
    expect(done).toContain('曲目=1')
    expect(done).toContain('不可读=0')
    expect(done).toContain('跳过项=(无)')
    expect(
      warnLines().some((text) => text.includes('不可读取') || text.includes('整次同步中止'))
    ).toBe(false)
  })

  it('业务码 400 只跳过这张专辑，其他列表照常落库并保留专辑上次的曲目', async () => {
    if (!db) throw new Error('测试库未准备好')
    db.prepare(
      `INSERT INTO netease_playlist_item (list_root, playlist_id, song_id, position)
       VALUES ('root', '382082218', '555', 0)`
    ).run()
    client.listPlaylists.mockResolvedValue([liked])
    client.listAlbums.mockResolvedValue([album])
    client.playlistTrackIds.mockResolvedValue(['7'])
    client.albumTrackIds.mockRejectedValue(new NeteaseApiError('参数错误', 200, 400))

    const result = await syncCatalog()

    expect(result.skipped).toEqual([
      { playlistId: '382082218', title: ALBUM_TITLE, reason: 'album' }
    ])
    expect(result.trackCount).toBe(1)
    const line = lineMatching(warnLines(), 'id=382082218')
    expect(line).toContain('歌单不可读取')
    expect(line).toContain(`title=「${ALBUM_TITLE}」`)
    expect(line).toContain('kind=album')
    expect(line).toContain('serverCount=20')
    expect(line).toContain('status=200')
    expect(line).toContain('code=400')
    expect(line).toContain('分类=unreadable-unknown')
    expect(line).toContain('结果=跳过')
    expect(line).not.toContain('copyright-unplayable')
    expect(lineMatching(infoLines(), '同步完成')).toContain(
      `跳过项=id=382082218 kind=album title=「${ALBUM_TITLE}」 分类=unreadable-unknown`
    )
    const kept = db
      .prepare(
        `SELECT song_id FROM netease_playlist_item WHERE playlist_id = '382082218' ORDER BY position`
      )
      .all() as Array<{ song_id: string }>
    expect(kept).toEqual([{ song_id: '555' }])
    const states = db
      .prepare(`SELECT playlist_id, sync_state FROM netease_playlist ORDER BY sort_index`)
      .all() as Array<{ playlist_id: string; sync_state: string }>
    expect(states).toEqual([
      { playlist_id: '1', sync_state: 'ok' },
      { playlist_id: '382082218', sync_state: 'unreadable' }
    ])
  })

  it('整张专辑的曲目都无法在线播放时写入曲目，并用版权文案而不是未知失败', async () => {
    if (!db) throw new Error('测试库未准备好')
    db.prepare(
      `INSERT INTO netease_playlist_item (list_root, playlist_id, song_id, position)
       VALUES ('root', '382082218', '555', 0)`
    ).run()
    client.listPlaylists.mockResolvedValue([liked])
    client.listAlbums.mockResolvedValue([album])
    client.playlistTrackIds.mockResolvedValue(['7'])
    client.albumTrackIds.mockResolvedValue({
      ids: ['11', '22'],
      playback: 'copyright',
      reason: '全部 2 首 privilege.st=-100 pl=0'
    })

    const result = await syncCatalog()

    expect(result.skipped).toEqual([
      { playlistId: '382082218', title: ALBUM_TITLE, reason: 'copyright' }
    ])
    expect(result.trackCount).toBe(3)
    const albumGroup = result.groups.find((group) => group.id === 'album')
    expect(albumGroup?.items[0]).toMatchObject({
      playlistId: '382082218',
      syncState: 'copyright',
      trackCount: 2
    })
    const line = lineMatching(infoLines(), 'id=382082218')
    expect(line).toContain('专辑在线不可播放')
    expect(line).toContain(`title=「${ALBUM_TITLE}」`)
    expect(line).toContain('kind=album')
    expect(line).toContain('分类=copyright-unplayable')
    expect(line).toContain('原因=全部 2 首 privilege.st=-100 pl=0')
    expect(line).toContain('结果=已更新曲目')
    expect(lineMatching(infoLines(), '同步完成')).toContain('版权不可播=1')
    expect(lineMatching(infoLines(), '同步完成')).toContain(
      `版权不可播项=id=382082218 kind=album title=「${ALBUM_TITLE}」 分类=copyright-unplayable`
    )
    expect(warnLines().some((text) => text.includes('分类=unreadable-unknown'))).toBe(false)
    const stored = db
      .prepare(
        `SELECT song_id FROM netease_playlist_item WHERE playlist_id = '382082218' ORDER BY position`
      )
      .all() as Array<{ song_id: string }>
    expect(stored).toEqual([{ song_id: '11' }, { song_id: '22' }])
    const states = db
      .prepare(`SELECT playlist_id, sync_state FROM netease_playlist ORDER BY sort_index`)
      .all() as Array<{ playlist_id: string; sync_state: string }>
    expect(states).toEqual([
      { playlist_id: '1', sync_state: 'ok' },
      { playlist_id: '382082218', sync_state: 'copyright' }
    ])
  })

  it('专辑里既有可播也有不可播曲目时不标记整张专辑，曲目仍然写入', async () => {
    client.listPlaylists.mockResolvedValue([])
    client.listAlbums.mockResolvedValue([album])
    client.albumTrackIds.mockResolvedValue({
      ids: ['11', '22'],
      playback: 'mixed',
      reason: '不可播=1 可播=1 缺权限=0，不把整张专辑标成暂时无法播放'
    })

    const result = await syncCatalog()

    expect(result.skipped).toEqual([])
    const line = lineMatching(infoLines(), '分类=mixed')
    expect(line).toContain(`id=382082218`)
    expect(line).toContain(`title=「${ALBUM_TITLE}」`)
    expect(line).toContain('kind=album')
    expect(line).toContain('不使用整张专辑版权文案')
    expect(infoLines().some((text) => text.includes('copyright-unplayable'))).toBe(false)
    if (!db) throw new Error('测试库未准备好')
    const state = db
      .prepare(`SELECT sync_state FROM netease_playlist WHERE playlist_id = '382082218'`)
      .get() as { sync_state: string }
    expect(state.sync_state).toBe('ok')
  })

  it('fee=8 但标记为可播的专辑不进跳过列表', async () => {
    client.listPlaylists.mockResolvedValue([])
    client.listAlbums.mockResolvedValue([album])
    client.albumTrackIds.mockResolvedValue({
      ids: ['11'],
      playback: 'playable',
      reason: '可播=1 缺权限=0'
    })

    const result = await syncCatalog()
    expect(result.skipped).toEqual([])
    expect(infoLines().some((text) => text.includes('copyright-unplayable'))).toBe(false)
    expect(infoLines().some((text) => text.includes('unreadable-unknown'))).toBe(false)
    if (!db) throw new Error('测试库未准备好')
    const state = db
      .prepare(
        `SELECT sync_state, track_count FROM netease_playlist WHERE playlist_id = '382082218'`
      )
      .get() as { sync_state: string; track_count: number }
    expect(state).toEqual({ sync_state: 'ok', track_count: 1 })
  })

  it.each([
    ['登录失效', new NeteaseApiError('登录态已失效（code 301）', 200, 301)],
    ['限流', new NeteaseApiError('操作频繁', 200, -460)],
    ['HTTP 429', new NeteaseApiError('too many requests', 429, 0)]
  ])('%s 仍然中止整次同步，不写曲目关系', async (_label, error) => {
    if (!db) throw new Error('测试库未准备好')
    client.listPlaylists.mockResolvedValue([liked])
    client.listAlbums.mockResolvedValue([album])
    client.playlistTrackIds.mockResolvedValue(['7'])
    client.albumTrackIds.mockRejectedValue(error)

    await expect(syncCatalog()).rejects.toThrow('同步中断')
    expect(
      infoLines().some((text) => text.includes('明细拉取完成') || text.includes('同步完成'))
    ).toBe(false)
    const written = db
      .prepare(`SELECT song_id FROM netease_playlist_item WHERE playlist_id = '1'`)
      .all()
    expect(written).toEqual([])
  })

  it('超时仍然中止整次同步', async () => {
    const timeout = new Error('The operation was aborted due to timeout')
    timeout.name = 'TimeoutError'
    client.listPlaylists.mockResolvedValue([liked])
    client.listAlbums.mockResolvedValue([])
    client.playlistTrackIds.mockRejectedValue(timeout)

    await expect(syncCatalog()).rejects.toThrow('同步中断：拉取歌单「我喜欢的音乐」失败')
    expect(infoLines().some((text) => text.includes('同步完成'))).toBe(false)
    const line = lineMatching(warnLines(), '整次同步中止')
    expect(line).toContain('title=「我喜欢的音乐」')
    expect(line).toContain('status=-')
    expect(line).toContain('code=-')
  })

  it('非接口错误中止时 status/code 记为 -，标题和 id 仍在', async () => {
    client.listPlaylists.mockResolvedValue([liked])
    client.listAlbums.mockResolvedValue([])
    client.playlistTrackIds.mockRejectedValue(new Error('socket hang up'))

    await expect(syncCatalog()).rejects.toThrow(
      '同步中断：拉取歌单「我喜欢的音乐」失败（socket hang up）'
    )

    const line = lineMatching(warnLines(), '歌单明细拉取失败')
    expect(line).toContain('title=「我喜欢的音乐」')
    expect(line).toContain('id=1')
    expect(line).toContain('kind=liked')
    expect(line).toContain('serverCount=1')
    expect(line).toContain('status=-')
    expect(line).toContain('code=-')
  })
})
