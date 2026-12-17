import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ISongInfo } from 'src/types/globals'
import { guardPlayerActions } from './activeSongListContext'
import { icloudOpen } from './icloudLibrary'

describe('guardPlayerActions', () => {
  beforeEach(() => {
    icloudOpen.value = false
  })

  it('allows player mutation actions when playing a local smart-playlist track', async () => {
    const delSong = vi.fn()
    const delAllAbove = vi.fn()
    const moveToListLibrary = vi.fn()
    const moveToLikeLibrary = vi.fn()
    const moveToSetLibrary = vi.fn()
    const moveToMixtapeLibrary = vi.fn()
    const exportTrack = vi.fn()
    const handleMoveSong = vi.fn()
    const runtime = {
      playingData: {
        playingSong: {
          filePath: 'D:/Music/track.mp3',
          savedFilterSourceUuid: 'list-source-1'
        } as ISongInfo
      }
    }
    const guarded = guardPlayerActions(runtime, {
      delSong,
      delAllAbove,
      moveToListLibrary,
      moveToLikeLibrary,
      moveToSetLibrary,
      moveToMixtapeLibrary,
      exportTrack,
      handleMoveSong
    })

    guarded.delSong()
    guarded.delAllAbove({ confirmed: true })
    guarded.moveToListLibrary()
    guarded.moveToLikeLibrary()
    guarded.moveToSetLibrary()
    guarded.moveToMixtapeLibrary()
    guarded.exportTrack()
    guarded.handleMoveSong('target-1')

    expect(delSong).toHaveBeenCalledTimes(1)
    expect(delAllAbove).toHaveBeenCalledWith({ confirmed: true })
    expect(moveToListLibrary).toHaveBeenCalledTimes(1)
    expect(moveToLikeLibrary).toHaveBeenCalledTimes(1)
    expect(moveToSetLibrary).toHaveBeenCalledTimes(1)
    expect(moveToMixtapeLibrary).toHaveBeenCalledTimes(1)
    expect(exportTrack).toHaveBeenCalledTimes(1)
    expect(handleMoveSong).toHaveBeenCalledWith('target-1')
  })

  it('still blocks local mutation actions when playing an iCloud track or while iCloud is open', () => {
    const delSong = vi.fn()
    const guardedCloud = guardPlayerActions(
      {
        playingData: {
          playingSong: {
            filePath: 'icloud-song:a.mp3',
            icloudOrigin: { relativePath: 'a.mp3', rootToken: 'root', key: 'icloud-song:a.mp3' }
          } as ISongInfo
        }
      },
      { delSong }
    )
    guardedCloud.delSong()
    expect(delSong).not.toHaveBeenCalled()

    icloudOpen.value = true
    const guardedOpen = guardPlayerActions(
      {
        playingData: {
          playingSong: {
            filePath: 'D:/Music/track.mp3',
            savedFilterSourceUuid: 'list-source-1'
          } as ISongInfo
        }
      },
      { delSong }
    )
    guardedOpen.delSong()
    expect(delSong).not.toHaveBeenCalled()
  })
})
