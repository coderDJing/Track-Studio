import { describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import { useHorizontalBrowseTransportController } from './useHorizontalBrowseTransportController'
import { useHorizontalBrowseTransportMutations } from './useHorizontalBrowseTransportMutations'

const setup = (resolveDeckSong: (deck: 'top' | 'bottom') => ISongInfo | null = () => null) => {
  const controller = useHorizontalBrowseTransportController()
  const transport = controller.nativeTransport
  const mutations = useHorizontalBrowseTransportMutations({
    ...controller,
    touchDeckInteraction: vi.fn(),
    resolveDeckSong,
    resolveDeckMasterTempoEnabled: () => true,
    resolveDeckDurationSeconds: () => 60
  })
  return { transport, mutations }
}

describe('双轨状态提交', () => {
  it('sends exact active ranges from late cue updates without changing sync or resending unrelated edits', async () => {
    const song = ref({ filePath: 'deck.wav', timeBasisOffsetMs: 25 } as ISongInfo)
    const { mutations } = setup((deck) => (deck === 'top' ? song.value : null))
    const invoke = vi.fn().mockResolvedValue(null)
    vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
    try {
      const cue = {
        sec: 1,
        loopEndSec: 1.25,
        source: 'rekordbox',
        isLoop: true,
        activeLoop: true,
        loopNumerator: 1,
        loopDenominator: 2
      }
      song.value.memoryCues = [cue]
      await nextTick()
      const expected = { activeLoopStartSec: 1.025, activeLoopEndSec: 1.275, activeLoopBeats: 0.5 }
      expect(invoke.mock.lastCall?.[1]).toMatchObject({ top: expected, allowPhaseAlignment: false })
      song.value.memoryCues = [{ ...cue, comment: 'updated' }]
      await nextTick()
      expect(invoke).toHaveBeenCalledOnce()
      await mutations.commitDeckStateToNative('top')
      expect(invoke.mock.lastCall?.[3]).toMatchObject(expected)
      song.value.memoryCues = [{ ...cue, source: 'frkb', loopNumerator: 0, loopDenominator: 0 }]
      await nextTick()
      expect(invoke.mock.lastCall?.[1].top).toMatchObject({
        activeLoopStartSec: 1,
        activeLoopEndSec: 1.25
      })
      expect(invoke.mock.lastCall?.[1].top).not.toHaveProperty('activeLoopBeats')
      song.value.memoryCues = [{ ...cue, activeLoop: false }]
      await nextTick()
      expect(invoke.mock.lastCall?.[1].top).not.toHaveProperty('activeLoopStartSec')
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it('Master 交接使用当前实时倍率，显式指定的倍率仍优先', async () => {
    const { transport, mutations } = setup()
    const commit = vi.spyOn(transport, 'setState').mockResolvedValue(transport.state)
    vi.spyOn(transport, 'setLeader').mockResolvedValue(transport.state)
    transport.setLiveClockPlaybackRate('top', 1.13)
    transport.setLiveClockPlaybackRate('bottom', 1.08)
    await mutations.toggleDeckMaster('bottom')
    expect(commit.mock.calls[0][0].top.playbackRate).toBe(1.13)
    expect(commit.mock.calls[0][0].bottom.playbackRate).toBe(1.08)
    expect(mutations.buildDeckStateForNative('top', { playbackRate: 1 }).playbackRate).toBe(1)
  })

  it('等待快照时已取消或已达到目标的请求不会再次翻转 Sync', async () => {
    const { transport, mutations } = setup()
    vi.spyOn(transport, 'snapshot').mockResolvedValue(transport.state)
    const disable = vi.spyOn(transport, 'setSyncEnabled').mockResolvedValue(transport.state)
    const align = vi.spyOn(transport, 'alignToLeader').mockResolvedValue(transport.state)
    let current = true
    const pending = mutations.triggerDeckBeatSync('top', true, () => current)
    current = false
    await pending
    transport.state.top.syncEnabled = true
    await mutations.triggerDeckBeatSync('top', true, () => true)
    expect(disable).not.toHaveBeenCalled()
    expect(align).not.toHaveBeenCalled()
  })
})
