import { createPinia, setActivePinia } from 'pinia'
import { effectScope, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { beginPlaybackSelection } from '@renderer/utils/songListPlaybackSelection'
import { buildLiteSongInfo } from '../../../../main/services/songInfoLite'
import { useHorizontalBrowseModePlaybackHandoff } from './useHorizontalBrowseModePlaybackHandoff'

it.each(['load', 'sync', 'complete'] as const)(
  'only restores position and playback for the current handoff (%s)',
  async (stage) => {
    setActivePinia(createPinia())
    const runtime = useRuntimeStore()
    const song = buildLiteSongInfo('audition.wav')
    runtime.mainWindowBrowseMode = 'horizontal'
    runtime.mainWindowPlaybackHandoff = {
      id: 1,
      sourceMode: 'browser',
      targetMode: 'horizontal',
      song,
      songListUUID: 'audition',
      songListData: [song],
      currentSec: 19,
      shouldPlay: true
    }
    let finish!: () => void
    const gate = new Promise<void>((resolve) => {
      finish = resolve
    })
    const assign = vi.fn(async () => {
      const isCurrent = beginPlaybackSelection('top')
      if (stage === 'load') await gate
      return isCurrent
    })
    const sync = vi.fn(async () => {
      if (stage === 'sync') await gate
    })
    const seek = vi.fn()
    const play = vi.fn()
    const commit = vi.fn(async () => {})
    const done = vi.fn(async () => {})
    vi.stubGlobal('window', { setTimeout, clearTimeout })
    const scope = effectScope()
    try {
      const shell = scope.run(() =>
        useHorizontalBrowseModePlaybackHandoff({
          runtime,
          horizontalBrowseViewMode: ref('dual'),
          deckSyncState: {},
          faderPanelRef: ref(null),
          clearAllDeckCueMonitor: vi.fn(),
          stopAllDeckCuePreview: vi.fn(),
          resetAllDeckTempoNudgePlaybackRates: done,
          deactivateDualTransportSync: vi.fn(),
          nativeTransport: {
            setPlaying: done,
            setLeader: done,
            setSyncEnabled: sync,
            setPlaybackRate: done,
            snapshot: done
          },
          resolveDeckSong: () => song,
          resolveDeckPlaying: () => false,
          resolveDeckCurrentSeconds: () => 0,
          resolveDeckRenderCurrentSeconds: () => 0,
          resolveDeckDurationSeconds: () => 120,
          resolveTransportDeckSnapshot: vi.fn(),
          setDeckSong: vi.fn(),
          assignSongToDeck: assign,
          notifyDeckSeekIntent: seek,
          commitDeckStateToNative: commit,
          syncDeckRenderState: vi.fn(),
          handleDeckPlayPauseToggle: play
        })
      )!
      shell.markPlaybackHandoffReady()
      if (stage === 'complete') {
        await vi.waitFor(() => expect(play).toHaveBeenCalledExactlyOnceWith('top'))
        expect(seek).toHaveBeenCalledExactlyOnceWith('top', 19)
      } else {
        await vi.waitFor(() => expect(stage === 'load' ? assign : sync).toHaveBeenCalled())
        // Re-opening even the same file is a new playback intent.
        beginPlaybackSelection('top')
        finish()
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(commit).not.toHaveBeenCalled()
        expect(seek).not.toHaveBeenCalled()
        expect(play).not.toHaveBeenCalled()
      }
    } finally {
      finish()
      scope.stop()
      vi.unstubAllGlobals()
    }
  }
)
