import { shallowReactive } from 'vue'
import type { QqPlaylist, QqTrack } from '@shared/qqMusic'
import { qqActiveDownloads, qqDownloadIssues, qqLastView } from './qqMusic'
import { clearQqAccountPlaybackQueues, removeFromQqPlaybackQueues } from './qqMusicQueue'
import emitter from './mitt'
import { t } from './translate'

export type QqTracksRemoved = { id: string; mids?: readonly string[]; source: 'edit' | 'refresh' }

export function applyQqRemoval(
  id: string,
  mids?: readonly string[],
  source: QqTracksRemoved['source'] = 'edit'
) {
  if (mids?.length === 0) return
  if (source === 'edit') {
    if (id === 'downloaded') trackReads.clear()
    else trackReads.delete(trackReadKey(id))
  }
  emitter.emit('qqmusic/tracksRemoved', { id, mids, source } satisfies QqTracksRemoved)
  removeFromQqPlaybackQueues(id, mids)
}

export async function applyQqPlaylistEdit(id: string, mids?: string[]) {
  const owner = qqLastView.owner
  const partial: { removedMids: string[]; error: string } | undefined =
    await window.electron.ipcRenderer.invoke('qqmusic:edit', id, mids)
  if (owner === qqLastView.owner) applyQqRemoval(id, partial?.removedMids ?? mids)
  return partial
}

export async function editQqPlaylist(id: string, mids?: string[]) {
  const partial = await applyQqPlaylistEdit(id, mids)
  if (partial) throw new Error(partial.error)
}

export async function deleteQqLocalTracks(mids: Iterable<string>) {
  const owner = qqLastView.owner
  const ids = [...new Set(mids)]
  if (!ids.length) return
  const partial: { removedMids: string[]; error: string } | undefined =
    await window.electron.ipcRenderer.invoke('qqmusic:delete-local', ids, owner || undefined)
  if (owner !== qqLastView.owner) return
  const removed = partial?.removedMids ?? ids
  if (removed.length) {
    applyQqRemoval('downloaded', removed)
    emitter.emit('qqmusic/downloadedChanged')
  }
  if (partial) {
    const summary = t('qqMusic.localRemovalPartial', {
      removed: removed.length,
      failed: ids.length - removed.length
    })
    throw new Error([summary, partial.error].join('\n'))
  }
}

export type QqCatalogStatus = {
  viewKey: string
  loggedIn: boolean
  downloaded: number
  totalBytes?: number
}

export const qqCatalog = shallowReactive({
  lists: [] as QqPlaylist[],
  status: null as QqCatalogStatus | null,
  membership: '',
  syncing: false,
  revision: 0,
  error: '',
  albumError: false
})

export function publishQqCatalogStatus(status: QqCatalogStatus) {
  if (qqLastView.owner !== status.viewKey) {
    if (qqLastView.owner) clearQqAccountPlaybackQueues()
    qqDownloadIssues.value.clear()
    qqActiveDownloads.value = new Map()
    qqLastView.owner = status.viewKey
    qqLastView.playlist = ''
    qqCatalog.lists = []
    qqCatalog.membership = ''
  }
  const previous = qqCatalog.status
  if (
    previous?.viewKey !== status.viewKey ||
    previous?.loggedIn !== status.loggedIn ||
    previous?.downloaded !== status.downloaded ||
    previous?.totalBytes !== status.totalBytes
  ) {
    qqCatalog.status = status
  }
}

let syncing: Promise<void> | undefined
let readingStatus: Promise<QqCatalogStatus> | undefined
const trackReads = new Map<string, Promise<QqTrack[]>>()
const trackReadKey = (id: string) => JSON.stringify([qqCatalog.status?.viewKey, id])

export function readQqCatalogStatus(): Promise<QqCatalogStatus> {
  if (readingStatus) return readingStatus
  const task: Promise<QqCatalogStatus> = window.electron.ipcRenderer
    .invoke('qqmusic:status')
    .finally(() => {
      if (readingStatus === task) readingStatus = undefined
    })
  readingStatus = task
  return task
}

export function readQqPlaylistTracks(id: string): Promise<QqTrack[]> {
  const key = trackReadKey(id)
  const running = trackReads.get(key)
  if (running) return running
  const task: Promise<QqTrack[]> = window.electron.ipcRenderer
    .invoke('qqmusic:tracks', id)
    .finally(() => {
      if (trackReads.get(key) === task) trackReads.delete(key)
    })
  trackReads.set(key, task)
  return task
}

let playbackRequest = 0
export function beginQqPlaybackRequest() {
  const request = ++playbackRequest
  const owner = qqLastView.owner
  return () => request === playbackRequest && owner === qqLastView.owner
}

let syncVersion = 0
export function syncQqCatalog(options: { sessionChanged?: boolean } = {}) {
  if (options.sessionChanged) {
    readingStatus = undefined
    ++playbackRequest
  } else if (syncing) return syncing
  const version = ++syncVersion
  const api = window.electron.ipcRenderer
  qqCatalog.syncing = true
  qqCatalog.error = ''
  qqCatalog.albumError = false
  syncing = (async () => {
    const status = await readQqCatalogStatus()
    if (version !== syncVersion) return
    publishQqCatalogStatus(status)
    if (!status.loggedIn) {
      qqCatalog.lists = []
      qqCatalog.membership = ''
      return
    }
    void api
      .invoke('qqmusic:membership')
      .then((level: string) => {
        if (version === syncVersion && qqCatalog.status?.viewKey === status.viewKey)
          qqCatalog.membership = level === 'green' || level === 'super' ? level : ''
      })
      .catch(() => {})
    const playlists: QqPlaylist[] = await api.invoke('qqmusic:playlists')
    if (version !== syncVersion || qqCatalog.status?.viewKey !== status.viewKey) return
    const albums: QqPlaylist[] = await api.invoke('qqmusic:albums').catch(() => {
      if (version === syncVersion && qqCatalog.status?.viewKey === status.viewKey)
        qqCatalog.albumError = true
      return qqCatalog.lists.filter((list) => list.kind === 'album')
    })
    if (version !== syncVersion || qqCatalog.status?.viewKey !== status.viewKey) return
    const next = [...playlists, ...albums]
    if (
      next.length !== qqCatalog.lists.length ||
      next.some(({ id, name, kind, count }, index) => {
        const previous = qqCatalog.lists[index]
        return (
          id !== previous.id ||
          name !== previous.name ||
          kind !== previous.kind ||
          count !== previous.count
        )
      })
    )
      qqCatalog.lists = next
  })()
    .catch((error: unknown) => {
      if (version === syncVersion)
        qqCatalog.error = error instanceof Error ? error.message : String(error)
    })
    .finally(() => {
      if (version !== syncVersion) return
      qqCatalog.revision += 1
      qqCatalog.syncing = false
      syncing = undefined
    })
  return syncing
}

let orphanRead: { key: string; result: Promise<string[]> } | undefined
export function readQqDownloadOrphans(mids: string[]): Promise<string[]> {
  const key = JSON.stringify([qqCatalog.status?.viewKey, qqCatalog.revision, [...mids].sort()])
  if (orphanRead?.key === key) return orphanRead.result
  const result: Promise<string[]> = window.electron.ipcRenderer
    .invoke('qqmusic:orphans')
    .catch((error: unknown) => {
      if (orphanRead?.key === key) orphanRead = undefined
      throw error
    })
  orphanRead = { key, result }
  return result
}
