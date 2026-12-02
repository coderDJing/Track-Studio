import type { QqPlaylist, QqTrack } from '@shared/qqMusic'
import { api, assertSession, object, sessionVersion } from './session'

export type AudioTrack = QqTrack & {
  numericId: number
  songType: number
  mediaId: string
  sizes: Record<string, number>
}
let current = -1
let playlists = new Map<string, QqPlaylist>()
let albums = new Map<string, QqPlaylist>()
const tracks = new Map<string, AudioTrack[]>()

function resetIfChanged() {
  const version = sessionVersion()
  assertSession(version)
  if (current !== version) {
    playlists.clear()
    albums.clear()
    tracks.clear()
    current = version
  }
  return version
}

export function parseTrack(raw: unknown): AudioTrack | null {
  const s = object(raw)
  const mid = String(s.mid ?? s.songmid ?? '')
  if (!/^[a-zA-Z0-9]{14}$/.test(mid)) return null
  const file = object(s.file)
  const pay = object(s.pay)
  return {
    mid,
    numericId: Number(s.id ?? s.songid),
    songType: Number(s.type ?? s.songtype ?? 0),
    mediaId: String(file.media_mid || mid),
    title: String(s.title || s.name || s.songname || mid),
    artist: Array.isArray(s.singer)
      ? s.singer
          .map((a) => String(object(a).name || ''))
          .filter(Boolean)
          .join(' / ')
      : '',
    album: String(object(s.album).name || s.albumname || ''),
    albumMid: String(object(s.album).mid || s.albummid || '') || undefined,
    seconds: Number(s.interval) || 0,
    canDownload: pay.pay_down === 0,
    sizes: {
      '128': Number(file.size_128mp3) || 0,
      '320': Number(file.size_320mp3) || 0,
      flac: Number(file.size_flac) || 0
    }
  }
}

export async function listPlaylists(strict = false) {
  const version = resetIfChanged()
  const result = new Map<string, QqPlaylist>()
  result.set('liked', { id: 'liked', name: '', kind: 'liked', count: 0 })
  let offset = 0
  for (;;) {
    const page = await api('/user/playlist?favoriteOffset=' + offset)
    assertSession(version)
    if (!Array.isArray(page.playlist)) throw new Error('QQ 音乐未返回歌单')
    for (const entry of page.playlist) {
      const raw = object(entry)
      if (Number(raw.dirId) === 201 && raw.dirName) {
        result.get('liked')!.count = Number(raw.songNum) || 0
        continue
      }
      const id = String(raw.tid || raw.dissid || '')
      if (!/^\d+$/.test(id)) {
        if (strict) throw new Error('QQ 音乐歌单清单不完整')
        continue
      }
      if (result.has(id)) continue
      result.set(id, {
        id,
        name: String(raw.dirName || raw.name || id),
        kind: raw.dirName ? 'created' : 'favorite',
        count: Number(raw.songNum ?? raw.songnum) || 0
      })
    }
    if (!page.more) break
    const next = Number(page.nextFavoriteOffset)
    if (!Number.isSafeInteger(next) || next <= offset)
      throw new Error('QQ 音乐歌单分页不完整，请刷新')
    offset = next
  }
  playlists = result
  return [...result.values()]
}

export async function listAlbums() {
  const version = resetIfChanged()
  const result = new Map<string, QqPlaylist>()
  let offset = 0
  for (;;) {
    const page = await api('/user/albums?limit=100&offset=' + offset)
    assertSession(version)
    if (!Array.isArray(page.albums)) throw new Error('QQ 音乐未返回收藏专辑')
    const before = result.size
    for (const entry of page.albums) {
      const album = object(entry)
      const mid = String(album.albumMid || album.albummid || album.mid || album.album_mid || '')
      if (!/^[a-zA-Z0-9]{1,64}$/.test(mid)) throw new Error('QQ 音乐返回了无法识别的收藏专辑')
      const id = 'album-' + mid
      result.set(id, {
        id,
        name: String(album.albumName || album.albumname || album.name || album.album_name || mid),
        kind: 'album',
        count: Number(album.songNum ?? album.total_song_num ?? album.songnum) || 0
      })
    }
    if (!page.more) break
    if (result.size === before) throw new Error('QQ 音乐收藏专辑分页不完整')
    offset += page.albums.length
  }
  albums = result
  return [...result.values()]
}
export async function listTracks(id: string, strict = false) {
  const version = resetIfChanged()
  const playlist = playlists.get(id) ?? albums.get(id)
  if (!playlist) throw new Error('请刷新 QQ 音乐歌单')
  const rows: unknown[] = []
  if (playlist.kind === 'album') {
    const response = object((await api('/getAlbumInfo?albummid=' + id.slice(6))).response)
    const album = object(response.data)
    if (
      response.code !== 0 ||
      !Array.isArray(album.list) ||
      Number(album.total_song_num || album.total || 0) > album.list.length
    )
      throw new Error('QQ 音乐未返回完整的专辑曲目')
    rows.push(...album.list)
  } else if (playlist.kind === 'favorite') {
    const response = object((await api('/getSongListDetail/' + id)).response)
    const detail = object(Array.isArray(response.cdlist) ? response.cdlist[0] : undefined)
    if (
      response.code !== 0 ||
      !Array.isArray(detail.songlist) ||
      Number(detail.hasmore) === 1 ||
      Number(detail.total_song_num || 0) > detail.songlist.length
    )
      throw new Error('QQ 音乐未返回完整歌单')
    rows.push(...detail.songlist)
  } else {
    const route =
      playlist.kind === 'liked' ? '/user/liked-songs?' : '/user/playlist-detail?tid=' + id + '&'
    const pages = new Set<string>()
    for (;;) {
      const page = await api(route + 'limit=100&offset=' + rows.length)
      assertSession(version)
      if (!Array.isArray(page.songs)) throw new Error('QQ 音乐未返回曲目')
      const signature = JSON.stringify(page.songs.map((s) => object(s).mid ?? object(s).songmid))
      if (pages.has(signature) || (page.more && !page.songs.length))
        throw new Error('QQ 音乐曲目分页不完整')
      pages.add(signature)
      rows.push(...page.songs)
      if (!page.more) break
    }
  }
  assertSession(version)
  const parsed = rows.map(parseTrack).filter((t): t is AudioTrack => t !== null)
  if (strict && (parsed.length !== rows.length || playlist.count > rows.length))
    throw new Error('QQ 音乐歌单仍有未核对的曲目')
  tracks.set(id, parsed)
  return parsed.map(({ mediaId, sizes, numericId, songType, ...track }, index) => ({
    ...track,
    playlistTrackNumber: index + 1,
    estimatedBytes: Math.max(sizes.flac, sizes['320'], sizes['128']) || undefined
  }))
}

export function tracksInSelectionOrder<T extends QqTrack>(
  source: T[],
  mids: readonly unknown[]
): T[] {
  const byMid = new Map(source.map((track) => [track.mid, track]))
  const selected: T[] = []
  for (const mid of new Set(mids)) {
    const track = typeof mid === 'string' && byMid.get(mid)
    if (track) selected.push(track)
  }
  return selected
}

export function selectedTracks(id: string, ids: unknown): AudioTrack[] {
  resetIfChanged()
  if ((!playlists.has(id) && !albums.has(id)) || !tracks.has(id) || !Array.isArray(ids))
    throw new Error('请先打开 QQ 音乐歌单')
  return tracksInSelectionOrder(tracks.get(id)!, ids)
}

export async function editPlaylist(id: string, mids?: string[]) {
  const version = resetIfChanged()
  const playlist = playlists.get(id) ?? albums.get(id)
  if (!playlist) throw new Error('请刷新 QQ 音乐歌单')
  if (mids === undefined) {
    if (playlist.kind === 'album')
      await api('/user/album/subscribe', true, false, { id: id.slice(6), subscribed: false })
    else if (playlist.kind === 'created')
      await api('/user/playlist/delete', true, false, { tid: id })
    else if (playlist.kind === 'favorite')
      await api('/user/playlist/subscribe', true, false, { tid: id, subscribed: false })
    else throw new Error('此歌单不可删除')
  } else {
    if (playlist.kind !== 'liked' && playlist.kind !== 'created') throw new Error('此歌单不可编辑')
    const selected = selectedTracks(id, mids)
    if (
      !selected.length ||
      selected.length !== new Set(mids).size ||
      selected.some(
        (t) => !Number.isSafeInteger(t.numericId) || t.numericId <= 0 || t.songType !== 0
      )
    )
      throw new Error('所选歌曲信息不完整，请刷新歌单')
    for (let i = 0; i < selected.length; i += 100) {
      const chunk = selected.slice(i, i + 100)
      try {
        assertSession(version)
        if (playlist.kind === 'liked')
          await api('/user/song/like/batch', true, false, {
            liked: false,
            songs: chunk.map((t) => ({ id: t.numericId, mid: t.mid, type: 0 }))
          })
        else
          await api('/user/playlist/tracks', true, false, {
            tid: id,
            op: 'del',
            songs: chunk.map((t) => ({ id: t.numericId, type: 0 }))
          })
      } catch (error) {
        if (!i) throw error
        return { removedMids: selected.slice(0, i).map((track) => track.mid), error: String(error) }
      }
    }
  }
}
