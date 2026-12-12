import { describe, expect, it } from 'vitest'
import { createHorizontalBrowseDragReleaseHandoff } from './horizontalBrowseDragReleaseHandoff'

describe('拖动松手后的波形交接', () => {
  it('同一次松手的三类事件各消费一次，不能反复吃掉之后的 Cue', () => {
    const handoff = createHorizontalBrowseDragReleaseHandoff({ normalizeSeconds: (sec) => sec })
    handoff.begin(10)
    expect(handoff.consume('seek-revision', 10)).toBe(true)
    expect(handoff.consume('seek-revision', 10.012)).toBe(false)
    expect(handoff.consume('playback-sync', 10.016)).toBe(true)
    expect(handoff.consume('playback-sync', 10.016)).toBe(false)
    expect(handoff.consume('stable-presentation', 10.025)).toBe(true)
    expect(handoff.matches(10)).toBe(false)
  })

  it('两次定位合并到同一轮更新时，距松手点 12ms 的 Cue 仍需精确重定位', () => {
    let revision = 6
    const options = { normalizeSeconds: (sec: number) => sec, seekRevision: () => revision }
    const handoff = createHorizontalBrowseDragReleaseHandoff(options)
    handoff.begin(10)
    revision += 2
    expect(handoff.matches(10.012)).toBe(false)
    expect(handoff.consume('playback-sync', 10.012)).toBe(false)
    expect(handoff.consume('seek-revision', 10.012)).toBe(false)
  })
})
