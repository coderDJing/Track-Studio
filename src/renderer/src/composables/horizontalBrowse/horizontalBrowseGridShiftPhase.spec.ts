// pnpm exec vitest run src/renderer/src/composables/horizontalBrowse/horizontalBrowseGridShiftPhase.spec.ts
import { describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import { createEmptyHorizontalBrowseTransportSnapshot } from '@shared/horizontalBrowseTransport'
import { buildHorizontalBrowseTransportGridPayload } from '@shared/horizontalBrowseTransportGrid'
import { createSongBeatGridMapV2FromFixedGrid } from '@shared/songBeatGridMapV2'
import { resolveHorizontalBrowseGridShiftMs } from './horizontalBrowseRawWaveformDetailExpose'
import { useHorizontalBrowseGridShiftPhase } from './horizontalBrowseGridShiftPhase'
import { useHorizontalBrowseRenderSync } from './useHorizontalBrowseRenderSync'

const filePath = 'D:/test/second.wav'
const makeGrid = (firstBeatMs: number) =>
  createSongBeatGridMapV2FromFixedGrid({
    bpm: 132,
    firstBeatMs,
    downbeatBeatOffset: 0,
    source: 'manual'
  })!

const setup = () => {
  const preview = ref(makeGrid(100))
  const linked = ref(true)
  const phase = useHorizontalBrowseGridShiftPhase({
    filePath: () => filePath,
    linked: () => linked.value,
    previewGrid: () => preview.value,
    alignPausedPreview: vi.fn()
  })
  const shift = (ms: number) => {
    preview.value = makeGrid(preview.value.clips[0].anchorSec * 1000 + ms)
    phase.apply(ms)
    return buildHorizontalBrowseTransportGridPayload({ filePath, beatGridMap: preview.value })!
  }
  return { linked, phase, preview, shift }
}

describe('双轨同步时网格预览与原生播放位置交接', () => {
  it.each(['top', 'bottom'] as const)(
    '124 / 132 同步到 128，%s 为 Master 时连点右移只补偿一次',
    (leader) => {
      const { shift, phase, preview } = setup()
      const snapshot = createEmptyHorizontalBrowseTransportSnapshot()
      snapshot.stateRevision = 1
      for (const deck of ['top', 'bottom'] as const) {
        const bpm = deck === 'top' ? 124 : 132
        Object.assign(snapshot[deck], {
          loaded: true,
          playing: true,
          playingAudible: true,
          durationSec: 320,
          bpm,
          playbackRate: 128 / bpm,
          renderCurrentSec: 0.1 + ((deck === 'top' ? 488 : 8) * 60) / bpm,
          syncEnabled: true,
          syncLock: 'full',
          leader: deck === leader
        })
      }
      const sync = useHorizontalBrowseRenderSync({
        nativeTransport: { state: snapshot, snapshot: async () => snapshot },
        resolveTransportDeckSnapshot: (deck) => snapshot[deck],
        resolveDeckPlaying: () => true
      })
      const verifyPhase = () => {
        const topBeats = ((sync.topDeckRenderCurrentSeconds.value - 0.1) * 124) / 60
        const bottomSeconds = sync.bottomDeckRenderCurrentSeconds.value + phase.offsetSec.value
        const bottomBeats = ((bottomSeconds - preview.value.clips[0].anchorSec) * 132) / 60
        expect(topBeats - bottomBeats).toBeCloseTo(480, 5)
      }
      sync.syncDeckRenderState(1000)
      verifyPhase()
      const small = resolveHorizontalBrowseGridShiftMs(
        {
          resolveVisibleDurationSec: () => 12 * snapshot.bottom.playbackRate,
          resolveWrapWidth: () => 1600
        },
        1
      )
      shift(small)
      const firstSave = shift(small)
      const secondSave = shift(small)
      verifyPhase()
      for (const [index, payload] of [firstSave, secondSave].entries()) {
        const now = 1200 + index * 200
        snapshot.stateRevision!++
        snapshot.top.renderCurrentSec += 0.2 * snapshot.top.playbackRate
        snapshot.bottom.renderCurrentSec +=
          0.2 * snapshot.bottom.playbackRate + ((index === 0 ? 2 : 1) * small) / 1000
        sync.syncDeckRenderState({ snapshotAtMs: now, nowMs: now + 7 })
        phase.confirm(payload)
        verifyPhase()
      }
      expect(phase.offsetSec.value).toBe(0)
      sync.syncDeckRenderState({ nowMs: 1500, snapshotAtMs: 1400, force: 'all' })
      verifyPhase()
    }
  )

  it('反向连点时保留未提交的部分，忽略其他曲目的回包，解除同步后不再补偿', async () => {
    const { phase, shift, linked } = setup()
    const first = shift(5)
    const last = shift(-5)
    phase.confirm({ ...first, filePath: 'D:/test/other.wav' })
    expect(phase.offsetSec.value).toBe(0)
    phase.confirm(first)
    expect(phase.offsetSec.value).toBeCloseTo(-0.005)
    linked.value = false
    await nextTick()
    expect(phase.offsetSec.value).toBe(0)
    phase.confirm(last)
    expect(phase.offsetSec.value).toBe(0)
  })

  it('左移跨过零点时用原始锚点确认，不把第一拍折返当成整拍移动', () => {
    const { phase, shift } = setup()
    const first = shift(-99)
    const last = shift(-5)
    phase.confirm(first)
    expect(phase.offsetSec.value).toBeCloseTo(-0.005)
    phase.confirm(last)
    expect(phase.offsetSec.value).toBe(0)
  })
})
