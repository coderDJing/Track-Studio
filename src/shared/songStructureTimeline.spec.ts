import { describe, expect, it } from 'vitest'
import { buildLiteSongInfo } from '../main/services/songInfoLite'
import { createSongBeatGridMapV2FromFixedGrid } from './songBeatGridMapV2'
import type { PlaybackRangeSettingsLike } from './playbackRange'
import { resolveSectionJumpSeconds, resolveSongStructureTimeline } from './songStructureTimeline'

// 使用只有 U 盘原生段落的曲目，验证跳转和播放器段落条走同一条时间线。
const kinds = ['intro', 'up', 'chorus', 'down', 'up', 'chorus', 'chorus', 'outro'] as const
const timeline = resolveSongStructureTimeline({
  song: {
    ...buildLiteSongInfo('track.wav'),
    externalSourceKind: 'usb',
    rekordboxPhrase: {
      source: 'rekordbox',
      durationSec: 80,
      sections: kinds.map((kind, i) => ({
        kind,
        variant: 0,
        startBeat: 20 * i + 1,
        endBeat: 20 * i + 21,
        fillStartBeat: null,
        startSec: 10 * i,
        endSec: 10 * i + 10,
        fillStartSec: null
      }))
    }
  }
})
const drops = {
  enablePlaybackRange: true,
  playbackRangeMode: 'section',
  playbackRangeSectionKinds: ['lift', 'drop']
}
const jump = (position: number, direction: -1 | 1, setting: PlaybackRangeSettingsLike = {}) =>
  resolveSectionJumpSeconds(timeline, position, direction, setting)

describe('播放器段落跳转', () => {
  it('提前播放期间连续按键不会停在同一段，也不会修改段落条的真实起点', () => {
    const song = {
      ...buildLiteSongInfo('track.wav'),
      beatGridMap: createSongBeatGridMapV2FromFixedGrid({ bpm: 120, downbeatBeatOffset: 0 })!
    }
    const setting = { ...drops, playbackRangeSectionPreRollBars: 2 }
    const seek = (position: number, direction: -1 | 1) =>
      resolveSectionJumpSeconds(timeline, position, direction, setting, song)
    expect(seek(0, 1)).toBe(16)
    expect(seek(16, 1)).toBe(46)
    expect(seek(46.1, 1)).toBe(56)
    expect(seek(56, 1)).toBeUndefined()
    expect(seek(56.1, -1)).toBe(46)
    expect(seek(46, -1)).toBe(16)
    expect(seek(16, -1)).toBeUndefined()
    expect(seek(40, -1)).toBe(16)
    expect(timeline.sections[2].startSec).toBe(20)
    expect(
      resolveSectionJumpSeconds(timeline, 10, 1, { ...setting, enablePlaybackRange: false }, song)
    ).toBe(20)
  })

  it('以高亮段为起点，连按逐段前进，回跳可到第 0 秒', () => {
    let position = 8
    for (const start of [10, 20, 30]) {
      position = jump(position, 1)!
      expect(position).toBe(start)
    }
    expect(jump(30, -1)).toBe(20)
    expect(jump(19.9, -1)).toBe(0)
    expect(jump(22, 1, { ...drops, enablePlaybackRange: false })).toBe(30)
    expect(jump(22, 1, { ...drops, playbackRangeMode: 'custom' })).toBe(30)
  })

  it('首尾不循环，音频终点仍属于最后一个高亮段', () => {
    expect(jump(0, -1)).toBeUndefined()
    expect(jump(5, -1)).toBeUndefined()
    expect(jump(72, 1)).toBeUndefined()
    expect(jump(80, -1)).toBe(60)
  })

  it('按勾选类型跳过中间段，连续两个 DROP 仍可分别试听', () => {
    expect(jump(22, 1, drops)).toBe(50)
    expect(jump(50, 1, drops)).toBe(60)
    expect(jump(65, -1, drops)).toBe(50)
    expect(jump(45, -1, drops)).toBe(20)
    expect(jump(45, 1, drops)).toBe(50)
    expect(jump(60, 1, drops)).toBeUndefined()
  })

  it('指定多个类型时分别取第一个或最后一个，按播放顺序跳转', () => {
    const selected = { ...drops, playbackRangeSectionKinds: ['lift', 'build'] }
    const first = { ...selected, playbackRangeSectionMatchMode: 'first' }
    const last = { ...selected, playbackRangeSectionMatchMode: 'last' }
    expect(jump(0, 1, first)).toBe(10)
    expect(jump(10, 1, first)).toBe(20)
    expect(jump(20, 1, first)).toBeUndefined()
    expect(jump(0, 1, last)).toBe(40)
    expect(jump(40, 1, last)).toBe(60)
  })

  it('段落间隙可双向跳转，没有段落或未命中时不跳', () => {
    const gap = { ...timeline, sections: timeline.sections.filter((s) => s.startSec !== 10) }
    expect(resolveSectionJumpSeconds(gap, 15, -1, {})).toBe(0)
    expect(resolveSectionJumpSeconds(gap, 15, 1, {})).toBe(20)
    const empty = resolveSongStructureTimeline({ song: null })
    expect(resolveSectionJumpSeconds(empty, 10, 1, {})).toBeUndefined()
    expect(jump(20, 1, { ...drops, playbackRangeSectionKinds: ['bridge'] })).toBeUndefined()
  })
})
