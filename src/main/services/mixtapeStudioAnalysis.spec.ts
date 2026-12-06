import { beforeEach, describe, expect, it, vi } from 'vitest'
import { listMixtapeItems } from '../mixtapeDb'
import {
  enqueueKeyAnalysisList,
  isKeyAnalysisPathQueued,
  keyAnalysisEvents
} from './keyAnalysisQueue'
import { resolveStudioMixtapeAnalysis } from './mixtapeStudioAnalysis'
import { loadSharedSongGridDefinitions } from './sharedSongGrid'
import { createSongBeatGridMapV2FromClips } from '../../shared/songBeatGridMapV2'

vi.mock('../mixtapeDb', () => ({ listMixtapeItems: vi.fn() }))
vi.mock('./sharedSongGrid', () => ({ loadSharedSongGridDefinitions: vi.fn() }))
vi.mock('./mixtapeStudioSourceGrid', () => ({ pinFirstStudioSourceGrids: vi.fn() }))
vi.mock('./keyAnalysisQueue', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    enqueueKeyAnalysisList: vi.fn(),
    isKeyAnalysisPathQueued: vi.fn(),
    keyAnalysisEvents: new EventEmitter()
  }
})

const first = '/music/first.wav'
const second = '/music/second.wav'
const outside = '/music/outside.wav'
const cachedGrid = {
  filePath: first,
  bpm: 128,
  firstBeatMs: 63,
  beatGridMap: createSongBeatGridMapV2FromClips(
    [
      { startSec: 0, anchorSec: 0.063, bpm: 128, downbeatBeatOffset: 0 },
      { startSec: 10, anchorSec: 10.053, bpm: 129, downbeatBeatOffset: 2 }
    ],
    'analysis'
  )
}
const item = (filePath: string) => ({
  id: filePath,
  playlistUuid: 'studio',
  filePath,
  mixOrder: 1,
  createdAtMs: 1
})

describe('Studio library analysis', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(listMixtapeItems).mockReturnValue([item(first), item(second)])
  })

  it('returns the canonical grid as-is and ignores files outside the project', async () => {
    vi.mocked(loadSharedSongGridDefinitions).mockResolvedValue(new Map([[first, cachedGrid]]))
    const result = await resolveStudioMixtapeAnalysis(
      'studio',
      [first, outside],
      new AbortController().signal
    )
    expect(loadSharedSongGridDefinitions).toHaveBeenCalledExactlyOnceWith([first])
    expect(enqueueKeyAnalysisList).not.toHaveBeenCalled()
    expect(cachedGrid.beatGridMap?.clips).toHaveLength(2)
    expect(result.results[0]).toBe(cachedGrid)
    expect(result.unresolved).toEqual([])
  })

  it('queues only missing grid data and reads back the library result after completion', async () => {
    const nextGrid = { ...cachedGrid, filePath: second }
    vi.mocked(loadSharedSongGridDefinitions)
      .mockResolvedValueOnce(new Map([[first, cachedGrid]]))
      .mockResolvedValueOnce(new Map([[second, nextGrid]]))
    vi.mocked(isKeyAnalysisPathQueued).mockReturnValue(true)
    vi.mocked(enqueueKeyAnalysisList).mockImplementation(() => {
      queueMicrotask(() => {
        vi.mocked(isKeyAnalysisPathQueued).mockReturnValue(false)
        keyAnalysisEvents.emit('analysis-stage-update', { filePath: second, stage: 'job-done' })
      })
    })
    const result = await resolveStudioMixtapeAnalysis(
      'studio',
      [first, second],
      new AbortController().signal
    )
    expect(enqueueKeyAnalysisList).toHaveBeenCalledExactlyOnceWith([second], 'medium', {
      source: 'foreground',
      preemptible: true,
      includeStructure: false
    })
    expect(loadSharedSongGridDefinitions).toHaveBeenLastCalledWith([second])
    expect(result.results).toEqual([cachedGrid, nextGrid])
    expect(keyAnalysisEvents.listenerCount('analysis-stage-update')).toBe(0)
  })
})
