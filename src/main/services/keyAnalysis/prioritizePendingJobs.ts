import { normalizePath, type KeyAnalysisJob } from './types'

export function selectPendingJobs(
  filePaths: string[],
  pendingByPath: ReadonlyMap<string, KeyAnalysisJob>
): KeyAnalysisJob[] {
  const jobs = new Set<KeyAnalysisJob>()
  for (const filePath of filePaths) {
    const job = pendingByPath.get(normalizePath(filePath.trim()))
    if (job && !(job.category === 'waveform-preview' && job.waveformOnly)) jobs.add(job)
  }
  return Array.from(jobs)
}

export function promotePendingJobs(jobs: KeyAnalysisJob[], pendingQueues: KeyAnalysisJob[][]) {
  const selected = new Set(jobs)
  for (const queue of pendingQueues) {
    let index = 0
    for (const job of queue) {
      if (!selected.has(job)) queue[index++] = job
    }
    queue.length = index
  }
  for (const job of jobs) {
    job.priority = 'high'
    job.source = 'foreground'
    job.userPrioritized = true
  }
}
