// pnpm exec vitest run .github/scripts/retry-release-macos.spec.mjs
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { checkReleaseRetry, handleRetryEvent, retryMacAllocation } from './retry-release-macos.mjs'

const rc = '2.0.2-rc.202612221751'
const stable = '2.0.2'

function fixture(tag = rc, attempt = 1) {
  const run = {
    id: 123,
    head_branch: tag,
    head_sha: 'commit',
    run_number: 30,
    run_attempt: attempt,
    updated_at: new Date(Date.now() - 60 * 60_000).toISOString(),
    status: 'completed',
    event: 'push',
    conclusion: 'failure'
  }
  const job = {
    id: 456,
    run_attempt: attempt,
    name: 'build_mac',
    labels: ['macos-latest'],
    conclusion: 'cancelled',
    runner_id: 0,
    runner_name: '',
    steps: [],
    check_run_url: 'https://api.github.com/repos/owner/repo/check-runs/789'
  }
  const jobs = [
    { name: 'build_win', conclusion: 'success' },
    { name: 'typecheck', conclusion: 'success' },
    job,
    { name: 'release', conclusion: 'skipped' }
  ]
  const annotations = [
    {
      annotation_level: 'failure',
      message: 'The job was not acquired by Runner of type hosted even after multiple attempts'
    }
  ]
  const live = { ...run }
  const runs = [live]
  const tags = [tag, 'ffmpeg-dev-assets']
  const writes = []
  const api = (url, method) => {
    if (method === 'POST') return writes.push(url)
    switch (url) {
      case `actions/runs/123/attempts/${attempt}/jobs?per_page=100`:
        return { jobs, total_count: jobs.length }
      case 'check-runs/789/annotations?per_page=100':
        return annotations
      case 'git/matching-refs/tags/':
        return tags.map((name) => ({ ref: 'refs/tags/' + name }))
      case 'actions/workflows/release.yml/runs?per_page=100':
        return { workflow_runs: runs }
      default:
        throw new Error('Unexpected request ' + url)
    }
  }
  return { run, job, jobs, live, tags, runs, annotations, api, writes }
}

describe('macOS runner allocation retries', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-22T11:22:09Z'))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it.each([
    [1, 10],
    [2, 20],
    [3, 30],
    [4, 30],
    [5, 30],
    [6, 30]
  ])(
    'waits before retry %i for %i minutes, then re-runs only the affected job',
    async (attempt, minutes) => {
      const f = fixture(rc, attempt)
      f.run.updated_at = new Date().toISOString()
      const wait = vi.fn(async () => {
        expect(f.writes).toEqual([])
      })
      await handleRetryEvent(f.api, { workflow_run: f.run }, wait)
      expect(wait).toHaveBeenCalledExactlyOnceWith(minutes * 60_000)
      expect(f.writes).toEqual(['actions/jobs/456/rerun'])
    }
  )

  it('counts elapsed time when resuming a failed tag and cannot reset the limit', async () => {
    const f = fixture(rc, 3)
    f.live.updated_at = '2026-12-22T11:18:09Z'
    const wait = vi.fn()
    await handleRetryEvent(f.api, { inputs: { tag: rc } }, wait)
    expect(wait).toHaveBeenCalledExactlyOnceWith(26 * 60_000)
    expect(f.writes).toHaveLength(1)
    f.live.run_attempt = 7
    await handleRetryEvent(f.api, { inputs: { tag: rc } }, wait)
    expect(wait).toHaveBeenCalledTimes(1)
    expect(f.writes).toHaveLength(1)
  })

  it.each(['new tag', 'new run', 'cancelled', 'manual rerun', 'deleted tag'])(
    'rechecks eligibility after waiting when there is a %s',
    async (change) => {
      const f = fixture()
      f.run.updated_at = new Date().toISOString()
      const wait = vi.fn(async () => {
        if (change === 'new tag') f.tags.push('2.0.2-rc.202612221900')
        if (change === 'new run') f.runs.unshift({ head_branch: rc, run_number: 31 })
        if (change === 'cancelled') f.live.conclusion = 'cancelled'
        if (change === 'manual rerun') f.live.run_attempt++
        if (change === 'deleted tag') f.tags.shift()
      })
      await retryMacAllocation(f.api, f.run, wait)
      expect(wait).toHaveBeenCalledOnce()
      expect(f.writes).toEqual([])
    }
  )

  it('does not wait or retry when a non-release tag is entered manually', async () => {
    const api = vi.fn()
    await handleRetryEvent(api, { inputs: { tag: 'main' } })
    expect(api).not.toHaveBeenCalled()
  })

  it.each([
    [rc, stable, 'build_mac', 'macos-latest', 1],
    [stable, rc, 'build_ffmpeg_mac_x64', 'macos-15-intel', 2]
  ])('retries only %s within its own channel', async (tag, other, name, label, attempt) => {
    const f = fixture(tag, attempt)
    f.job.name = name
    f.job.labels = [label]
    f.tags.push(other)
    f.runs.unshift({ head_branch: other, run_number: 31 })
    checkReleaseRetry(f.api, f.run.id, tag)
    await retryMacAllocation(f.api, f.run)
    expect(f.writes).toEqual(['actions/jobs/456/rerun'])
    // A duplicate completion notification must not request the next attempt.
    f.live.run_attempt++
    await retryMacAllocation(f.api, f.run)
    expect(f.writes).toHaveLength(1)
  })

  it.each([
    ['manually cancelled', { conclusion: 'cancelled' }],
    ['successful', { conclusion: 'success' }],
    ['manual dispatch', { event: 'workflow_dispatch' }],
    ['branch', { head_branch: 'main' }],
    ['exhausted', { run_attempt: 7 }]
  ])('ignores %s runs', async (_, change) => {
    const f = fixture()
    await retryMacAllocation(f.api, { ...f.run, ...change })
    expect(f.writes).toEqual([])
  })

  it.each([
    ['an assigned runner', { runner_id: 10 }],
    ['a build that started', { steps: [{ name: 'Checkout' }] }],
    ['a Windows job', { name: 'build_win', labels: ['windows-latest'] }],
    ['an earlier attempt', { run_attempt: 1 }]
  ])('does not retry %s', async (_, change) => {
    const f = fixture(rc, 2)
    Object.assign(f.job, change)
    await retryMacAllocation(f.api, f.run)
    expect(f.writes).toEqual([])
  })

  it('requires an explicit allocation failure and successful sibling jobs', async () => {
    const f = fixture()
    const annotation = f.annotations.pop()
    await retryMacAllocation(f.api, f.run)
    f.annotations.push({ ...annotation, message: 'The operation was canceled.' })
    await retryMacAllocation(f.api, f.run)
    f.annotations.push(annotation)
    f.jobs[0].conclusion = 'failure'
    await retryMacAllocation(f.api, f.run)
    expect(f.writes).toEqual([])
  })

  it.each(['tag', 'run', 'deleted'])('stops stale retries at both checks (%s)', async (kind) => {
    const f = fixture()
    if (kind === 'tag') f.tags.push('2.0.10-rc.202612221800')
    if (kind === 'run') f.runs.unshift({ head_branch: '2.0.2-rc.202612221800', run_number: 31 })
    if (kind === 'deleted') f.tags.shift()
    await retryMacAllocation(f.api, f.run)
    expect(f.writes).toEqual([])
    expect(() => checkReleaseRetry(f.api, f.run.id, rc)).toThrow('no longer the latest')
  })

  it('does not race a manual rerun or retry after cancellation', async () => {
    const f = fixture()
    f.live.status = 'queued'
    await retryMacAllocation(f.api, f.run)
    f.live.status = 'completed'
    f.live.conclusion = 'cancelled'
    await retryMacAllocation(f.api, f.run)
    expect(f.writes).toEqual([])
  })
})
