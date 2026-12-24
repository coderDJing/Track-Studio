// pnpm exec vitest run src/renderer/src/utils/beatGridQualityDisplay.spec.ts
import { describe, expect, it, vi } from 'vitest'
import type { ISongInfo } from 'src/types/globals'
import { resolveBeatGridQualityBadge, hasBeatGridQualityBadge } from './beatGridQualityDisplay'
import { isGridReviewed } from './beatGridReview'
import zh from '../i18n/locales/zh-CN/tracks.json'
import en from '../i18n/locales/en-US/tracks.json'

vi.mock('./beatGridReview', () => ({ isGridReviewed: vi.fn(() => false) }))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))

describe('Dynamic beat grid review hints', () => {
  it.each([
    ['downbeat', 'beatGridDownbeatReview'],
    ['pulse', 'beatGridPulseReview']
  ] as const)('shows %s in the BPM column until confirmed', (reason, key) => {
    const song = {
      filePath: 'test.wav',
      beatGridQuality: { status: 'unsure', reason, version: 'test' }
    } as ISongInfo
    expect(resolveBeatGridQualityBadge(song)).toEqual({
      badgeText: 'tracks.beatGridListenAgain',
      detailText: `tracks.${key}`
    })
    for (const locale of [zh, en]) {
      expect(locale.tracks[key]).toContain(locale.tracks.beatGridListenAgain)
    }
    expect(hasBeatGridQualityBadge(song, 'bpm')).toBe(true)
    expect(hasBeatGridQualityBadge(song, 'title')).toBe(false)
    vi.mocked(isGridReviewed).mockReturnValueOnce(true)
    expect(resolveBeatGridQualityBadge(song)).toBeNull()
  })
})
