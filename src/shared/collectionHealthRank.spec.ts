import { describe, expect, it } from 'vitest'
import {
  classifyDuplicateDuration,
  compareDuplicateKeep,
  parseHealthDurationSeconds
} from './collectionHealthRank'

describe('曲库体检重复分级', () => {
  it('解析分秒和时分秒', () => {
    expect(parseHealthDurationSeconds('03:30')).toBe(210)
    expect(parseHealthDurationSeconds('1:02:03')).toBe(3723)
    expect(parseHealthDurationSeconds('')).toBeNull()
    expect(parseHealthDurationSeconds('abc')).toBeNull()
  })

  it('按时长极差分成确定、可能和版本', () => {
    expect(classifyDuplicateDuration(['03:30', '03:30'])).toEqual({
      confidence: 'sure',
      durationSpreadSeconds: 0
    })
    expect(classifyDuplicateDuration(['03:30', '03:31']).confidence).toBe('sure')
    expect(classifyDuplicateDuration(['03:30', '03:32']).confidence).toBe('likely')
    expect(classifyDuplicateDuration(['03:30', '03:34']).confidence).toBe('versions')
    expect(classifyDuplicateDuration(['03:30', undefined])).toEqual({
      confidence: 'likely',
      durationSpreadSeconds: null
    })
  })

  it('无损优先于更高码率的有损文件', () => {
    const flac = { fileName: 'song.flac', bitrate: 900, size: 20 }
    const mp3 = { fileName: 'song.mp3', bitrate: 320, size: 8 }
    expect(compareDuplicateKeep(flac, mp3)).toBeLessThan(0)
    expect(compareDuplicateKeep(mp3, flac)).toBeGreaterThan(0)
    expect(
      compareDuplicateKeep(
        { fileName: 'a.mp3', bitrate: 320, size: 5 },
        { fileName: 'b.mp3', bitrate: 192, size: 9 }
      )
    ).toBeLessThan(0)
  })
})
