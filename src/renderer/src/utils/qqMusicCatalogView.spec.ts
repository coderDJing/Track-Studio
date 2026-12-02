import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { QqTrack } from '@shared/qqMusic'
import {
  beginQqPlaybackRequest,
  editQqPlaylist,
  qqCatalog,
  readQqCatalogStatus,
  readQqPlaylistTracks,
  syncQqCatalog,
  type QqCatalogStatus
} from './qqMusicCatalogView'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const invoke = vi.fn()
beforeEach(() => {
  setActivePinia(createPinia())
  invoke.mockReset()
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
})
afterEach(() => vi.unstubAllGlobals())

it('reads the new session after login even while the previous status request is pending', async () => {
  const previous = deferred<QqCatalogStatus>()
  const current = deferred<QqCatalogStatus>()
  invoke.mockReturnValueOnce(previous.promise).mockReturnValueOnce(current.promise)
  const oldSync = syncQqCatalog()
  const wasLatest = beginQqPlaybackRequest()
  const newSync = syncQqCatalog({ sessionChanged: true })
  expect(wasLatest()).toBe(false)
  const sharedRead = readQqCatalogStatus()
  previous.resolve({ viewKey: 'previous', loggedIn: true, downloaded: 0 })
  await oldSync
  expect(qqCatalog.syncing).toBe(true)
  expect(readQqCatalogStatus()).toBe(sharedRead)
  current.resolve({ viewKey: 'signed-out', loggedIn: false, downloaded: 0 })
  await newSync
  expect(qqCatalog.status?.viewKey).toBe('signed-out')
  expect(qqCatalog.lists).toEqual([])
  expect(invoke.mock.calls).toEqual([['qqmusic:status'], ['qqmusic:status']])
})

it('keeps the post-edit read shared when an older read finishes first', async () => {
  const previous = deferred<QqTrack[]>()
  const current = deferred<QqTrack[]>()
  invoke
    .mockReturnValueOnce(previous.promise)
    .mockResolvedValueOnce(undefined)
    .mockReturnValueOnce(current.promise)
  const oldRead = readQqPlaylistTracks('liked')
  await editQqPlaylist('liked', ['removed'])
  const newRead = readQqPlaylistTracks('liked')
  expect(newRead).not.toBe(oldRead)
  previous.resolve([])
  await oldRead
  expect(readQqPlaylistTracks('liked')).toBe(newRead)
  current.resolve([])
  await newRead
  expect(invoke).toHaveBeenCalledTimes(3)
})
