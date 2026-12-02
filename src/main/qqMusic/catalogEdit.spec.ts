import { beforeEach, expect, it, vi } from 'vitest'
import { editPlaylist, listAlbums, listPlaylists, listTracks, selectedTracks } from './catalog'
const api = vi.hoisted(() => vi.fn())
vi.mock('./session', () => ({
  api,
  assertSession: () => {},
  sessionVersion: () => 1,
  object: (v: unknown) => v ?? {}
}))
const mid = '00123456789abc'
beforeEach(async () => {
  api.mockReset().mockResolvedValueOnce({
    playlist: [
      { tid: '123', dirName: 'Owned' },
      { tid: '456', name: 'Saved' }
    ]
  })
  await listPlaylists()
})
it('retains the requested order when copying a selection from a sorted playlist', async () => {
  const other = '00123456789xyz'
  api.mockResolvedValueOnce({
    songs: [
      { mid, id: 1 },
      { mid: other, id: 2 }
    ]
  })
  await listTracks('liked')
  expect(selectedTracks('liked', [other, mid, 'missing', other]).map((row) => row.mid)).toEqual([
    other,
    mid
  ])
})
it('opens a saved album and unfollows it while protecting its track list', async () => {
  api.mockResolvedValueOnce({
    albums: [{ albumMid: 'abC123', albumName: 'Saved album', songNum: 1 }]
  })
  const [album] = await listAlbums()
  expect(album).toEqual({ id: 'album-abC123', name: 'Saved album', kind: 'album', count: 1 })
  api.mockResolvedValueOnce({ response: { code: 0, data: { list: [{ mid, id: 82 }], total: 1 } } })
  expect(await listTracks(album.id, true)).toMatchObject([{ mid, playlistTrackNumber: 1 }])
  expect(api).toHaveBeenLastCalledWith('/getAlbumInfo?albummid=abC123')
  await expect(editPlaylist(album.id, [mid])).rejects.toThrow()
  await editPlaylist(album.id)
  expect(api).toHaveBeenLastCalledWith('/user/album/subscribe', true, false, {
    id: 'abC123',
    subscribed: false
  })
})
it('rejects an incomplete catalog before calculating files eligible for deletion', async () => {
  api.mockResolvedValueOnce({ songs: [{ mid: 'invalid' }] })
  await expect(listTracks('123', true)).rejects.toThrow()
})
it('reports only the acknowledged batch if a later removal fails', async () => {
  const songs = Array.from({ length: 101 }, (_, n) => ({
    id: n + 1,
    mid: String(n).padStart(14, '0')
  }))
  api.mockResolvedValueOnce({ songs })
  await listTracks('liked')
  api.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('offline'))
  const mids = songs.map((song) => song.mid)
  expect(await editPlaylist('liked', mids)).toEqual({
    removedMids: mids.slice(0, 100),
    error: 'Error: offline'
  })
})
it('removes selected tracks only from editable lists using the catalog numeric ID', async () => {
  api.mockResolvedValueOnce({ songs: [{ mid, id: 82, type: 0 }] })
  await listTracks('123')
  await editPlaylist('123', [mid])
  expect(api).toHaveBeenLastCalledWith('/user/playlist/tracks', true, false, {
    tid: '123',
    op: 'del',
    songs: [{ id: 82, type: 0 }]
  })
  await expect(editPlaylist('456', [mid])).rejects.toThrow()
  await expect(editPlaylist('123', ['invalid'])).rejects.toThrow()
})
it('distinguishes removing a like, deleting a created list, and unfollowing a saved list', async () => {
  api.mockResolvedValueOnce({ songs: [{ mid, id: 82, type: 0 }] })
  await listTracks('liked')
  await editPlaylist('liked', [mid])
  expect(api).toHaveBeenLastCalledWith('/user/song/like/batch', true, false, {
    liked: false,
    songs: [{ id: 82, mid, type: 0 }]
  })
  await expect(editPlaylist('liked')).rejects.toThrow()
  await editPlaylist('123')
  expect(api).toHaveBeenLastCalledWith('/user/playlist/delete', true, false, { tid: '123' })
  await editPlaylist('456')
  expect(api).toHaveBeenLastCalledWith('/user/playlist/subscribe', true, false, {
    tid: '456',
    subscribed: false
  })
})
