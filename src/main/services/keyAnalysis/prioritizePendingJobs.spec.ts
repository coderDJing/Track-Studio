import { describe, expect, it } from 'vitest'
import { selectPendingJobs, promotePendingJobs } from './prioritizePendingJobs'
import { normalizePath, type KeyAnalysisJob } from './types'

const createJob = (jobId: number, priority: KeyAnalysisJob['priority']): KeyAnalysisJob => {
  const filePath = `D:/music/${jobId}.mp3`
  return {
    jobId,
    filePath,
    normalizedPath: normalizePath(filePath),
    priority,
    source: priority === 'background' ? 'background' : 'foreground',
    fastAnalysis: false,
    includeStructure: true,
    manualBatchIds: ['batch']
  }
}

describe('batch priority for pending analysis', () => {
  it('moves selected jobs once and in list order, preserving the jobs and other queue entries', () => {
    const high = createJob(1, 'high')
    const alreadyHigh = createJob(2, 'high')
    const low = createJob(3, 'low')
    const waiting = createJob(4, 'low')
    const background = createJob(5, 'background')
    const active = createJob(6, 'medium')
    const queues = [[high, alreadyHigh], [], [low, waiting], [background]]
    const pending = new Map(queues.flat().map((job) => [job.normalizedPath, job]))

    const jobs = selectPendingJobs(
      [background.filePath, active.filePath, low.filePath, alreadyHigh.filePath, low.filePath],
      pending
    )
    expect(queues).toEqual([[high, alreadyHigh], [], [low, waiting], [background]])
    expect(background.priority).toBe('background')
    promotePendingJobs(jobs, queues)

    expect(jobs.concat(queues[0])).toEqual([background, low, alreadyHigh, high])
    expect(queues).toEqual([[high], [], [waiting], []])
    expect(pending.get(background.normalizedPath)).toBe(background)
    expect(background).toMatchObject({
      priority: 'high',
      source: 'foreground',
      includeStructure: true,
      manualBatchIds: ['batch']
    })
    expect(active.priority).toBe('medium')
  })

  it('reports no eligible jobs for either an empty queue or an unrelated selection', () => {
    const waiting = createJob(1, 'low')
    const active = createJob(2, 'high')
    const pending = new Map([[waiting.normalizedPath, waiting]])

    expect(selectPendingJobs([waiting.filePath], new Map())).toEqual([])
    expect(selectPendingJobs([active.filePath], pending)).toEqual([])
  })

  it('skips automatic waveform-only previews while keeping explicit waveform reanalysis eligible', () => {
    const preview = {
      ...createJob(1, 'low'),
      category: 'waveform-preview',
      waveformOnly: true
    } as const
    const reanalysis = {
      ...createJob(2, 'medium'),
      category: 'manual-batch',
      analysisTargets: { waveform: true }
    } as const
    const pending = new Map<string, KeyAnalysisJob>([
      [preview.normalizedPath, preview],
      [reanalysis.normalizedPath, reanalysis]
    ])

    expect(selectPendingJobs([preview.filePath, reanalysis.filePath], pending)).toEqual([
      reanalysis
    ])
  })
})
