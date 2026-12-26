// Run: pnpm exec vitest run src/shared/playbackBarJump.spec.ts
import { describe, expect, it } from 'vitest'
import { buildLiteSongInfo } from '../main/services/songInfoLite'
import { resolvePlaybackBarJumpSeconds as jump } from './playbackBarJump'
import {
  createSongBeatGridMapV2FromClips,
  createSongBeatGridMapV2FromFixedGrid
} from './songBeatGridMapV2'

const song = buildLiteSongInfo('track.wav')
const dynamic = {
  ...song,
  bpm: 120,
  beatGridMap: createSongBeatGridMapV2FromClips(
    [
      { startSec: 0, anchorSec: 0.1, bpm: 120, downbeatBeatOffset: 0 },
      { startSec: 4, anchorSec: 4.1, bpm: 150, downbeatBeatOffset: 1 }
    ],
    'manual'
  )!
}

describe('播放器按小节快进、快退', () => {
  it('按曲速计算相对位移，保留拍内位置', () => {
    expect(jump({ ...song, bpm: 128 }, 11.375, 8, 60)).toBe(26.375)
    expect(jump({ ...song, bpm: 120 }, 11.375, 8, 60)).toBe(27.375)
    expect(jump({ ...song, bpm: 128 }, 11.375, -4, 60)).toBe(3.875)
  })

  it('固定拍网优先于曲目上的旧 BPM，不吸附到第一拍', () => {
    const beatGridMap = createSongBeatGridMapV2FromFixedGrid({
      bpm: 128,
      firstBeatMs: 180,
      downbeatBeatOffset: 2
    })!
    expect(jump({ ...song, beatGridMap, bpm: 110 }, 2.25, 8, 60)).toBe(17.25)
  })

  it('跨过变速点时按连续拍号双向跳转', () => {
    // 2.35 秒和 5.9 秒分别在 120 BPM 与 150 BPM 的半拍位置，相隔八拍。
    expect(jump(dynamic, 2.35, 2, 10)).toBe(5.9)
    expect(jump(dynamic, 5.9, -2, 10)).toBe(2.35)
  })

  it('支持旧版段落分析中的固定速度，忽略缺少对应网格的带签名分析', () => {
    const songStructure = {
      formatVersion: 1,
      algorithmVersion: 1,
      durationSec: 60,
      bpm: 120,
      firstBeatMs: 0,
      barBeatOffset: 0,
      phraseBars: 8,
      sections: []
    }
    expect(jump({ ...song, songStructure }, 5, 4, 60)).toBe(13)
    const stale = { ...songStructure, beatGridSignature: 'other' }
    expect(jump({ ...song, songStructure: stale }, 5, 4, 60)).toBeUndefined()
  })

  it('不超过真实播放时长，快退不越过曲首', () => {
    for (const track of [dynamic, { ...song, bpm: 120 }]) {
      expect(jump(track, 0.1, -8, 50.125)).toBe(0)
      expect(jump(track, 50, 8, 50.125)).toBe(50.125)
    }
  })

  it('缺少可用速度或变速网格时，不按固定时长或首段 BPM 跳转', () => {
    expect(jump(null, 5, 8, 60)).toBeUndefined()
    expect(jump(song, 5, 8, 60)).toBeUndefined()
    expect(jump({ ...song, bpm: 120, beatGridStatus: 'no-bpm' }, 5, 8, 60)).toBeUndefined()
    expect(jump({ ...dynamic, beatGridStatus: 'no-bpm' }, 5, 8, 60)).toBeUndefined()
    expect(jump({ ...song, bpm: 120, beatGridResultShape: 'dynamic' }, 5, 8, 60)).toBeUndefined()
    const invalid = { ...dynamic, beatGridMap: { ...dynamic.beatGridMap, clips: [] } }
    expect(jump(invalid, 5, 8, 60)).toBeUndefined()
  })

  it('无效时间、速度和非整小节不会触发跳转', () => {
    for (const bpm of [0, -1, NaN, Infinity]) {
      expect(jump({ ...song, bpm }, 5, 8, 60)).toBeUndefined()
    }
    expect(jump(dynamic, NaN, 1, 60)).toBeUndefined()
    expect(jump(dynamic, 5, 1, 0)).toBeUndefined()
    expect(jump(dynamic, 5, 1, Infinity)).toBeUndefined()
    expect(jump(dynamic, 5, 1.5, 60)).toBeUndefined()
    expect(jump(dynamic, 5, 0, 60)).toBeUndefined()
  })
})
