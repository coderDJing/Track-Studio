// Run: pnpm exec vitest run src/renderer/src/pages/modules/songPlayer/usePlayerDeleteAllAbove.spec.ts
import { createPinia, setActivePinia } from 'pinia'
import { ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { RECYCLE_BIN_UUID } from '@shared/recycleBin'
import type { ISongInfo } from 'src/types/globals'
import { createDelAllAbove } from './usePlayerDeleteAllAbove'

vi.mock('vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue')>()),
  onUnmounted: vi.fn()
}))
vi.mock('@renderer/components/confirmDialog', () => ({ default: vi.fn() }))
vi.mock('@renderer/utils/libraryUtils', () => ({
  default: { getLibraryTreeByUUID: () => undefined }
}))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
vi.mock('@renderer/utils/externalPlaylist', () => ({ removeExternalPlaylistSongs: vi.fn() }))
vi.mock('@renderer/utils/neteaseLocalFiles', () => ({ deleteNeteaseLocalFiles: vi.fn() }))
vi.mock('@renderer/utils/neteaseActions', () => ({ removeNeteasePlaylistTracks: vi.fn() }))
vi.mock('@renderer/utils/qqMusicSourceActions', () => ({ removeQqPlayerDownloads: vi.fn() }))

afterEach(() => vi.unstubAllGlobals())

it.each([false, true])(
  'reconciles a partial failure when switched away is %s',
  async (switched) => {
    setActivePinia(createPinia())
    const runtime = useRuntimeStore()
    const [failed, deleted, current, added] = ['failed', 'deleted', 'current', 'added'].map(
      (name) => ({ filePath: `/RecycleBin/${name}.wav` }) as ISongInfo
    )
    const playing = runtime.playingData
    playing.playingSongListUUID = RECYCLE_BIN_UUID
    playing.playingSong = current
    playing.playingSongListData = [failed, deleted, current]
    let complete!: (_event: unknown, payload: unknown) => void
    const invoke = vi.fn().mockResolvedValue({ accepted: true, jobId: 'delete' })
    vi.stubGlobal('window', {
      electron: {
        ipcRenderer: {
          invoke,
          on(_channel: string, handler: typeof complete) {
            complete = handler
            return vi.fn()
          }
        }
      }
    })

    const removeAbove = createDelAllAbove({
      runtime,
      isFileOperationInProgress: ref(false),
      isReadOnlyPlaybackSource: () => false
    })
    await removeAbove({ confirmed: true })
    expect(invoke).toHaveBeenCalledWith('recycleBin:permanently-delete-background', [
      failed.filePath,
      deleted.filePath
    ])
    expect(playing.playingSongListData).toEqual([current])
    if (switched) {
      playing.playingSongListUUID = 'another-playlist'
      playing.playingSong = added
      playing.playingSongListData = [added]
    } else {
      playing.playingSongListData.push(added)
    }
    complete(null, {
      jobId: 'delete',
      summary: { success: 1, failed: 1, removedPaths: [deleted.filePath] }
    })
    expect(playing.playingSongListData).toEqual(switched ? [added] : [failed, current, added])
    expect(playing.playingSong).toEqual(switched ? added : current)
  }
)
