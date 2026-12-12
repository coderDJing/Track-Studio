import { describe, expect, it, vi } from 'vitest'
import { useHorizontalBrowseTransportController } from './useHorizontalBrowseTransportController'
import { useHorizontalBrowseTransportMutations } from './useHorizontalBrowseTransportMutations'

const setup = () => {
  const controller = useHorizontalBrowseTransportController()
  const transport = controller.nativeTransport
  const mutations = useHorizontalBrowseTransportMutations({
    ...controller,
    touchDeckInteraction: vi.fn(),
    resolveDeckSong: () => null,
    resolveDeckMasterTempoEnabled: () => true,
    resolveDeckDurationSeconds: () => 60
  })
  return { transport, mutations }
}

describe('双轨状态提交', () => {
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
