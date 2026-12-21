import { ipcMain, type BrowserWindow } from 'electron'
import store from '../store'
import { randomUUID } from 'node:crypto'
import { editPlaylist, listAlbums, listPlaylists, listTracks, selectedTracks } from './catalog'
import { appendQqSet, fulfillQqSet, resolveQqSetItem } from './setPending'
import { previewCache } from './previewCache'
import { playback } from './audio'
import {
  downloadedTracks,
  existingLocalTrack,
  localTrack,
  storeTrack,
  qqMusicViewKey,
  trashQqDownloads
} from './downloads'
import {
  assertSession,
  api,
  cancelLogin,
  loggedIn,
  logout,
  object,
  pollLogin,
  sessionVersion,
  startLogin
} from './session'
import { importOnlineTracks } from '../netease/import'
import { createProgressSender } from '../window/mainWindow/progress'
import type { QqDownloadFailure, QqDownloadResult } from '@shared/qqMusic'
import { getQqDownloadIssue, QqDownloadError } from './downloadIssue'

async function localizeSelection(id: string, mids: string[], reportDownload = false) {
  const version = sessionVersion()
  const database = store.databaseDir
  const assertDatabase = () => {
    if (database !== store.databaseDir) throw new Error('曲库已切换')
  }
  const requested = [...new Set(mids)]
  let online: ReturnType<typeof selectedTracks> = []
  if (id !== 'downloaded') {
    try {
      online = selectedTracks(id, requested)
    } catch (error) {
      if (!reportDownload || !(error instanceof QqDownloadError)) throw error
      return {
        items: [],
        errors: [],
        failures: requested.map((mid) => ({ mid, title: '', issue: error.issue }))
      }
    }
  }
  const byId = new Map(online.map((track) => [track.mid, track]))
  const items = []
  const errors: string[] = []
  const failures: QqDownloadFailure[] = []
  for (const mid of requested) {
    assertDatabase()
    const track = byId.get(mid)
    try {
      if (id !== 'downloaded') assertSession(version)
      if (!track && id !== 'downloaded') throw new Error('曲目已不在歌单中')
      items.push(track ? await storeTrack(track) : await localTrack(mid))
    } catch (error) {
      failures.push({ mid, title: track?.title || '', issue: getQqDownloadIssue(error) })
      errors.push(
        (track?.title || mid) + ' · ' + (error instanceof Error ? error.message : String(error))
      )
    }
  }
  assertDatabase()
  if (id !== 'downloaded' && !reportDownload) assertSession(version)
  return { items, errors, failures }
}

export function registerQqMusicHandlers(window: () => BrowserWindow | null) {
  const notifySet = (playlistUuids: string[]) => {
    const win = window()
    if (win && !win.isDestroyed()) win.webContents.send('qqmusic:set-updated', { playlistUuids })
  }
  ipcMain.handle(
    'qqmusic:append-set',
    (
      _,
      target: string,
      playlist: string,
      mids: string[],
      cues?: import('./setPending').QqSetCues[]
    ) => appendQqSet(target, playlist, mids, notifySet, cues)
  )
  ipcMain.handle(
    'qqmusic:fulfill-set',
    (_, payload: string | { filePath: string; setItemId: string }) =>
      typeof payload === 'string'
        ? fulfillQqSet(payload, notifySet)
        : resolveQqSetItem(payload.filePath, payload.setItemId, notifySet)
  )
  ipcMain.handle('qqmusic:status', async () => {
    const viewKey = qqMusicViewKey()
    const signedIn = loggedIn()
    const tracks = await downloadedTracks()
    return {
      viewKey,
      loggedIn: signedIn,
      downloaded: tracks.length,
      totalBytes: tracks.reduce((total, track) => total + (track.localBytes || 0), 0)
    }
  })
  ipcMain.handle('qqmusic:login-start', (_, options: unknown) =>
    startLogin(
      object(options).channel === 'qqmusic'
        ? 'qqmusic'
        : object(options).channel === 'wechat'
          ? 'wechat'
          : 'qq'
    )
  )
  ipcMain.handle('qqmusic:login-poll', (_, options: unknown) =>
    pollLogin(String(object(options).unikey || ''))
  )
  ipcMain.handle('qqmusic:login-cancel', (_, key: unknown) => cancelLogin(String(key)))
  ipcMain.handle('qqmusic:logout', () => {
    logout()
    previewCache.clear()
  })
  ipcMain.handle('qqmusic:cache-usage', () => previewCache.usage())
  ipcMain.handle('qqmusic:membership', async () => {
    const { vipLevel } = await api('/user/vip')
    return vipLevel === 'green' || vipLevel === 'super' || vipLevel === 'free'
      ? vipLevel
      : 'unknown'
  })
  ipcMain.handle('qqmusic:clear-cache', () => previewCache.clear())
  ipcMain.handle('qqmusic:edit', (_, id: string, mids?: string[]) => editPlaylist(id, mids))
  ipcMain.handle('qqmusic:playlists', () => listPlaylists())
  ipcMain.handle('qqmusic:albums', listAlbums)
  ipcMain.handle(
    'qqmusic:local-track',
    async (_, mid: string) => (await existingLocalTrack(mid))?.track ?? null
  )
  ipcMain.handle('qqmusic:tracks', async (_, id: unknown) => {
    if (id === 'downloaded') return downloadedTracks(true)
    const [tracks, local] = await Promise.all([listTracks(String(id)), downloadedTracks(true)])
    const downloaded = new Map(local.map((t) => [t.mid, t]))
    return tracks.map((t) => ({
      ...t,
      downloaded: downloaded.has(t.mid),
      localAudio: downloaded.get(t.mid)?.localAudio,
      localFilePath: downloaded.get(t.mid)?.localFilePath,
      localBytes: downloaded.get(t.mid)?.localBytes,
      localAnalysis: downloaded.get(t.mid)?.localAnalysis,
      waveformListRoot: downloaded.get(t.mid)?.waveformListRoot
    }))
  })
  ipcMain.handle('qqmusic:remove-local-candidates', async (_, id: string, mids?: string[]) => {
    const version = sessionVersion()
    const downloaded = new Set((await downloadedTracks()).map((t) => t.mid))
    if (!downloaded.size) return []
    if (mids)
      return selectedTracks(id, mids)
        .filter((t) => downloaded.has(t.mid))
        .map((t) => t.mid)
    const catalog = [...(await listPlaylists(true)), ...(await listAlbums())]
    const remaining = new Set(
      (await listTracks(id, true)).map((t) => t.mid).filter((mid) => downloaded.has(mid))
    )
    for (const p of catalog) {
      if (!remaining.size) break
      if (p.id !== id) for (const t of await listTracks(p.id, true)) remaining.delete(t.mid)
    }
    assertSession(version)
    return [...remaining]
  })
  ipcMain.handle('qqmusic:orphans', async () => {
    const version = sessionVersion()
    const remaining = new Set((await downloadedTracks()).map((t) => t.mid))
    for (const playlist of [...(await listPlaylists(true)), ...(await listAlbums())]) {
      if (!remaining.size) break
      for (const track of await listTracks(playlist.id, true)) remaining.delete(track.mid)
    }
    assertSession(version)
    return [...remaining]
  })
  ipcMain.handle('qqmusic:localize', (_, id: string, mids: string[]) => localizeSelection(id, mids))
  ipcMain.handle('qqmusic:delete-local', (_, mids: string[], viewKey?: string) =>
    trashQqDownloads(mids, viewKey)
  )
  ipcMain.handle(
    'qqmusic:download',
    async (_, id: string, mids: string[]): Promise<QqDownloadResult> => {
      const { items, failures } = await localizeSelection(id, mids, true)
      return { saved: items.map(({ track, audio }) => ({ mid: track.mid, audio })), failures }
    }
  )
  ipcMain.handle('qqmusic:play', async (_, id: unknown, mid: unknown) => {
    if (id === 'downloaded')
      return { url: (await localTrack(String(mid))).filePath, preview: false }
    const track = selectedTracks(String(id), [mid])[0]
    if (!track) throw new Error('QQ 音乐曲目不存在')
    const local = await existingLocalTrack(track.mid)
    if (local) return { url: local.filePath, preview: false }
    return playback(track)
  })
  ipcMain.handle('qqmusic:import', async (_, args: unknown) => {
    const p = object(args)
    const version = sessionVersion()
    const cached = p.playlistId === 'downloaded'
    if (!Array.isArray(p.mids) || !p.mids.every((mid): mid is string => typeof mid === 'string'))
      throw new Error('无效的 QQ 音乐曲目选择')
    const requested = [...new Set(p.mids)]
    const online = cached ? [] : selectedTracks(String(p.playlistId), requested)
    const byId = new Map(online.map((track) => [track.mid, track]))
    const metadata = cached
      ? new Map((await downloadedTracks()).map((track) => [track.mid, track]))
      : byId
    const sendProgress = createProgressSender(window)
    const progressId = 'qq_import_' + randomUUID()
    try {
      return await importOnlineTracks(
        {
          songListPath: String(p.songListPath || ''),
          songListUUID: String(p.songListUUID || ''),
          pushFingerprintLibrary: p.pushFingerprintLibrary === true,
          deduplicateMode:
            p.deduplicateMode === 'batch' || p.deduplicateMode === 'none'
              ? p.deduplicateMode
              : 'library',
          progressId,
          sendProgress
        },
        requested.map((songId) => {
          const track = metadata.get(songId)
          return { songId, title: track?.title || '', artist: track?.artist || '' }
        }),
        async (mid) => {
          if (cached) {
            const local = await existingLocalTrack(mid)
            if (!local) throw new Error('本地下载已不存在')
            return local
          }
          assertSession(version)
          const t = byId.get(mid)
          if (!t) throw new Error('曲目已不在歌单中')
          return storeTrack(t)
        },
        'qqMusic'
      )
    } finally {
      sendProgress({ id: progressId, dismiss: true })
    }
  })
}
