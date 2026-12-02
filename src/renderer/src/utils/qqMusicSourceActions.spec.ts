import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { publishQqCatalogStatus, qqCatalog } from './qqMusicCatalogView'
import { changeQqMusicSource } from './qqMusicSourceActions'

vi.mock('@renderer/components/confirmDialog', () => ({ default: async () => 'confirm' }))

const status = { viewKey: 'test-library', loggedIn: true, downloaded: 4 }
const invoke = vi.fn()
beforeEach(() => {
  setActivePinia(createPinia())
  useRuntimeStore().setting.qqMusicRemoveLocalFiles = 'delete'
  publishQqCatalogStatus(status)
  qqCatalog.lists = [{ id: 'liked', kind: 'liked', name: 'Liked', count: 4 }]
  invoke.mockReset()
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
})
afterEach(() => vi.unstubAllGlobals())

it('only cleans confirmed, still-absent tracks that had a download at confirmation', async () => {
  const ids = ['removed', 'unconfirmed', 'added-back', 'no-local-file']
  invoke.mockImplementation(async (channel: string) => {
    if (channel === 'qqmusic:remove-local-candidates') return ids.slice(0, 3)
    if (channel === 'qqmusic:edit')
      return { removedMids: ['removed', 'added-back', 'no-local-file'], error: 'cloud failed' }
    if (channel === 'qqmusic:tracks') return [{ mid: 'added-back' }]
    if (channel === 'qqmusic:status') return status
    if (channel === 'qqmusic:playlists' || channel === 'qqmusic:albums') return []
  })
  await expect(changeQqMusicSource('liked', 'netease.removeFromPlaylist', ids)).rejects.toThrow(
    'cloud failed'
  )
  expect(invoke.mock.calls.filter(([channel]) => channel === 'qqmusic:delete-local')).toEqual([
    ['qqmusic:delete-local', ['removed'], status.viewKey]
  ])
})
