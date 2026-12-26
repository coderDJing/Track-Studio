// Run: pnpm exec vitest run src/renderer/src/pages/modules/songsArea/composables/useSetPlaylistFlow.spec.ts
import { describe, expect, it, vi } from 'vitest'
import { reactive, ref } from 'vue'
import { createSongsAreaState } from '@renderer/stores/runtime'
import type { ISongInfo } from 'src/types/globals'
import { useSetPlaylistFlow } from './useSetPlaylistFlow'

const track = (setItemId: string, playlistTrackNumber: number) =>
  ({ setItemId, playlistTrackNumber, filePath: 'same.mp3' }) as ISongInfo

function setup() {
  const active = ref(true)
  const songsAreaState = reactive(createSongsAreaState())
  songsAreaState.songInfoArr = [track('outro', 8), track('intro', 1), track('repeat', 5)]
  const params = {
    enabled: () => active.value,
    runtime: {
      focusArea: 'library' as const,
      selectedPlaylistIds: ['set'],
      activeMenuUUID: 'menu',
      songDragSuppressClickUntilMs: 0
    },
    songsAreaState,
    activatePaneIfNeeded: vi.fn(),
    cancelPendingRepeatSingleClickDeselect: vi.fn(),
    cancelPendingShiftSelect: vi.fn(),
    scrollToIndexIfNeeded: vi.fn(),
    flash: vi.fn(),
    songDblClick: vi.fn()
  }
  return { active, ...params, ...useSetPlaylistFlow(params) }
}

describe('SET playlist flow', () => {
  it('keeps saved order across filtered gaps without sorting the table in place', () => {
    const { flowSongs, songsAreaState } = setup()
    expect(flowSongs.value.map((s) => s.setItemId)).toEqual(['intro', 'repeat', 'outro'])
    expect(songsAreaState.songInfoArr.map((s) => s.setItemId)).toEqual(['outro', 'intro', 'repeat'])
    songsAreaState.songInfoArr = [track('repeat', 1), track('intro', 2)]
    expect(flowSongs.value).toBe(songsAreaState.songInfoArr)
  })

  it('uses the current table position of the exact SET entry and forwards the deck modifier', () => {
    const view = setup()
    view.selectFlowSong('repeat')
    expect(view.songsAreaState.selectedSongFilePath).toEqual(['repeat'])
    expect(view.scrollToIndexIfNeeded).toHaveBeenCalledWith(2)
    expect(view.flash).toHaveBeenCalledWith('repeat')
    expect(view.runtime.focusArea).toBe('songsArea')
    expect(view.runtime.selectedPlaylistIds).toEqual([])
    expect(view.songDblClick).not.toHaveBeenCalled()
    const event = { shiftKey: true } as MouseEvent
    view.activateFlowSong('repeat', event)
    expect(view.songDblClick).toHaveBeenCalledWith(view.songsAreaState.songInfoArr[2], event)
  })

  it('ignores stale hits after filtering or switching playlists, even if the same file remains', () => {
    const view = setup()
    view.songsAreaState.searchQuery = 'intro'
    view.songsAreaState.songInfoArr = [track('intro', 1)]
    const event = { shiftKey: false } as MouseEvent
    view.selectFlowSong('repeat')
    view.activateFlowSong('repeat', event)
    view.active.value = false
    expect(view.flowSongs.value).toEqual([])
    view.selectFlowSong('intro')
    view.activateFlowSong('intro', event)
    expect(view.songsAreaState.searchQuery).toBe('intro')
    expect(view.songsAreaState.selectedSongFilePath).toEqual([])
    expect(view.activatePaneIfNeeded).not.toHaveBeenCalled()
    expect(view.songDblClick).not.toHaveBeenCalled()
  })

  it('lets missing entries be located and leaves pending downloads to the normal player', () => {
    const view = setup()
    const event = { shiftKey: false } as MouseEvent
    view.songsAreaState.songInfoArr = [
      { ...track('missing', 1), fileMissing: true },
      { ...track('pending', 2), neteasePendingDownload: true }
    ]
    view.selectFlowSong('missing')
    expect(view.scrollToIndexIfNeeded).toHaveBeenCalledWith(0)
    view.activateFlowSong('missing', event)
    expect(view.songDblClick).not.toHaveBeenCalled()
    view.activateFlowSong('pending', event)
    expect(view.songDblClick).toHaveBeenCalledWith(view.songsAreaState.songInfoArr[1], event)
  })
})
