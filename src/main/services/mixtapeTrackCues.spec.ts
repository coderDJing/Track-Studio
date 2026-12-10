import { describe, expect, it, vi } from 'vitest'

vi.mock('./sharedSongHotCues', () => ({
  loadSharedSongHotCueDefinition: vi.fn(async () => null)
}))

vi.mock('./sharedSongMemoryCues', () => ({
  loadSharedSongMemoryCueDefinition: vi.fn(async () => null)
}))

import {
  attachSharedCuesToMixtapeListItems,
  enrichMixtapeAppendItemsWithSharedCues
} from './mixtapeTrackCues'
import { MIXTAPE_ANALYSIS_COPY_FIELDS } from './mixtapeAnalysisInfo'

describe('mixtapeTrackCues', () => {
  it('includes hotCues and memoryCues in MIXTAPE_ANALYSIS_COPY_FIELDS', () => {
    expect(MIXTAPE_ANALYSIS_COPY_FIELDS).toContain('hotCues')
    expect(MIXTAPE_ANALYSIS_COPY_FIELDS).toContain('memoryCues')
  })

  it('hydrates missing or empty cues on mixtape:list items without overwriting existing cues', async () => {
    const loadHotCues = vi.fn(async (filePath: string) => {
      if (filePath === 'D:/music/a.mp3') {
        return {
          hotCues: [{ slot: 0, sec: 12.5, label: 'A', color: '#42b883', source: 'rekordbox' }]
        }
      }
      if (filePath === 'D:/music/b.mp3') {
        return {
          hotCues: [{ slot: 1, sec: 99, label: 'B', color: '#e53935', source: 'manual' }]
        }
      }
      return null
    })
    const loadMemoryCues = vi.fn(async (filePath: string) => {
      if (filePath === 'D:/music/a.mp3') {
        return {
          memoryCues: [{ sec: 24.0, color: '#ef4444', source: 'rekordbox' }]
        }
      }
      if (filePath === 'D:/music/b.mp3') {
        return {
          memoryCues: [{ sec: 48.0, color: '#ef4444', source: 'manual' }]
        }
      }
      return null
    })

    const items = [
      {
        id: 'item-a',
        filePath: 'D:/music/a.mp3',
        infoJson: JSON.stringify({ bpm: 128, hotCues: [], memoryCues: [] })
      },
      {
        id: 'item-b',
        filePath: 'D:/music/b.mp3',
        infoJson: JSON.stringify({
          bpm: 130,
          hotCues: [{ slot: 0, sec: 5, label: 'A', color: '#00bcd4' }],
          memoryCues: [{ sec: 10, color: '#22c55e' }]
        })
      }
    ]

    const hydrated = await attachSharedCuesToMixtapeListItems(items, {
      loadHotCues,
      loadMemoryCues
    })

    expect(loadHotCues).toHaveBeenCalledTimes(1)
    expect(loadHotCues).toHaveBeenCalledWith('D:/music/a.mp3')
    expect(loadMemoryCues).toHaveBeenCalledTimes(1)
    expect(loadMemoryCues).toHaveBeenCalledWith('D:/music/a.mp3')

    const parsedA = JSON.parse(hydrated[0].infoJson || '{}')
    expect(parsedA.hotCues).toHaveLength(1)
    expect(parsedA.hotCues[0]).toMatchObject({ slot: 0, sec: 12.5, label: 'A' })
    expect(parsedA.memoryCues).toHaveLength(1)
    expect(parsedA.memoryCues[0]).toMatchObject({ sec: 24.0 })

    const parsedB = JSON.parse(hydrated[1].infoJson || '{}')
    expect(parsedB.hotCues).toHaveLength(1)
    expect(parsedB.hotCues[0]).toMatchObject({ slot: 0, sec: 5 })
    expect(parsedB.memoryCues).toHaveLength(1)
    expect(parsedB.memoryCues[0]).toMatchObject({ sec: 10 })
  })

  it('enriches append items lacking cues from shared cue definitions', async () => {
    const loadHotCues = vi.fn(async () => ({
      hotCues: [{ slot: 2, sec: 33.2, label: 'C', color: '#f59e0b' }]
    }))
    const loadMemoryCues = vi.fn(async () => ({
      memoryCues: [{ sec: 64.5, isLoop: true, loopEndSec: 72.5, color: '#ef4444' }]
    }))

    const items: Array<{ filePath: string; info?: Record<string, unknown> }> = [
      {
        filePath: 'D:/music/c.mp3',
        info: { bpm: 126, hotCues: [] }
      }
    ]

    await enrichMixtapeAppendItemsWithSharedCues(items, {
      loadHotCues,
      loadMemoryCues
    })

    expect(items[0].info?.hotCues).toHaveLength(1)
    expect(items[0].info?.memoryCues).toHaveLength(1)
  })
})
