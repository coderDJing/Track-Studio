import { describe, expect, it } from 'vitest'
import { createGridDispatchFilter, isDynamicGridHeavyJob } from './dynamicGridScheduler'
import type { KeyAnalysisJob } from './types'

const job = (jobId: number, overrides: Partial<KeyAnalysisJob> = {}): KeyAnalysisJob => ({
  jobId,
  filePath: `D:/music/${jobId}.mp3`,
  normalizedPath: `d:/music/${jobId}.mp3`,
  priority: 'medium',
  fastAnalysis: false,
  source: 'foreground',
  ...overrides
})

describe('dynamic grid scheduling', () => {
  it('only treats dynamic jobs that may scan the full track as heavy', () => {
    expect(isDynamicGridHeavyJob(job(1, { analysisGridMode: 'dynamic', needsBpm: true }))).toBe(
      true
    )
    expect(
      isDynamicGridHeavyJob(
        job(2, {
          analysisGridMode: 'dynamic',
          needsBpm: false,
          analysisTargets: { key: true, bpm: false }
        })
      )
    ).toBe(false)
    expect(
      isDynamicGridHeavyJob(job(3, { analysisGridMode: 'dynamic', forceAnalysis: true }))
    ).toBe(true)
    expect(isDynamicGridHeavyJob(job(4, { analysisGridMode: 'normal', needsBpm: true }))).toBe(
      false
    )
  })

  it('decides before prepareJob when needsBpm is still undefined', () => {
    // 队列在 prepareJob 之前调度，新 job 的 needsBpm 尚未解析。
    expect(
      isDynamicGridHeavyJob(
        job(5, {
          analysisGridMode: 'dynamic',
          forceAnalysis: true,
          analysisTargets: { key: false, bpm: true }
        })
      )
    ).toBe(true)
    expect(
      isDynamicGridHeavyJob(
        job(6, {
          analysisGridMode: 'dynamic',
          analysisTargets: { key: true, bpm: false }
        })
      )
    ).toBe(false)
    expect(isDynamicGridHeavyJob(job(7, { analysisGridMode: 'dynamic' }))).toBe(true)
  })

  const dynamic = (id: number) =>
    job(id, { analysisGridMode: 'dynamic', manualBatchIds: ['manual'] })

  it('keeps one Dynamic slot in smooth mode without blocking Normal or CPU work', () => {
    const active = new Map([[1, dynamic(1)]])
    const canStart = () => createGridDispatchFilter(active.values(), 2, false)
    expect(canStart()(dynamic(2))).toBe(false)
    expect(canStart()(job(3, { analysisGridMode: 'normal' }))).toBe(true)
    expect(canStart()(job(4, { analysisGridMode: 'dynamic', waveformOnly: true }))).toBe(true)
    active.delete(1)
    expect(canStart()(dynamic(2))).toBe(true)
  })

  it('shares grid capacity across manual Normal and Dynamic scans without boosting background work', () => {
    const active = [dynamic(1)]
    const eligible = createGridDispatchFilter(active, 2, true)
    expect(eligible(dynamic(2))).toBe(true)
    expect(eligible(job(3, { source: 'background', analysisGridMode: 'dynamic' }))).toBe(false)
    active.push(job(4, { analysisGridMode: 'normal', analysisTargets: { energy: true } }))
    const full = createGridDispatchFilter(active, 2, true)
    expect(full(dynamic(2))).toBe(false)
    expect(full(job(5, { analysisGridMode: 'normal' }))).toBe(false)
    expect(full(job(6, { analysisTargets: { key: true } }))).toBe(true)
  })

  it('counts every scan already running when switching back to smooth mode', () => {
    const active = new Map([
      [1, dynamic(1)],
      [2, dynamic(2)]
    ])
    const canStart = () => createGridDispatchFilter(active.values(), 2, false)(dynamic(3))
    expect(canStart()).toBe(false)
    active.delete(1)
    expect(canStart()).toBe(false)
    active.delete(2)
    expect(canStart()).toBe(true)
  })
})
