import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

// run_attempt 包含首次构建，手动重跑也占用次数。
const retryMinutes = [10, 20, 30, 30, 30, 30]
const macJobs = new Set(['build_ffmpeg_mac_x64', 'build_mac'])
const acquisitionFailure =
  /^The job was not acquired by Runner of type hosted even after multiple attempts\.?$/i

function channel(tag) {
  if (/^\d+\.\d+\.\d+-rc\.\d+$/.test(tag)) return 'rc'
  if (/^\d+\.\d+\.\d+$/.test(tag)) return 'stable'
  return null
}

// 同时核对标签和发布序号。新标签可能刚推送、尚未创建运行，旧事件也可能延迟到达。
function latestRelease(api, id, tag) {
  const group = channel(tag)
  if (!group) return null
  const tags = api('git/matching-refs/tags/').map(({ ref }) => ref.slice('refs/tags/'.length))
  if (!tags.includes(tag)) return null
  if (
    tags.some(
      (name) => channel(name) === group && name.localeCompare(tag, 'en', { numeric: true }) > 0
    )
  ) {
    return null
  }

  // 仅允许近期列表中可确认仍为最新的运行。找不到目标（包括已被挤出首页）时不重试。
  const { workflow_runs: runs } = api('actions/workflows/release.yml/runs?per_page=100')
  const current = runs.find(
    (run) => run.head_branch === tag && (id === null ? run.event === 'push' : run.id === id)
  )
  if (
    !current ||
    runs.some((run) => run.run_number > current.run_number && channel(run.head_branch) === group)
  )
    return null
  return current
}

export function checkReleaseRetry(api, id, tag) {
  if (channel(tag) && !latestRelease(api, id, tag)) {
    throw new Error(`Release ${id} is no longer the latest in its channel. Stopping this retry.`)
  }
}

export async function retryMacAllocation(api, run, wait = sleep) {
  const { id, head_branch: tag, run_attempt: attempt } = run
  if (run.event !== 'push' || run.conclusion !== 'failure' || !channel(tag)) {
    return 'Not a failed release tag push'
  }
  if (
    !Number.isSafeInteger(id) ||
    !Number.isInteger(attempt) ||
    attempt < 1 ||
    attempt > retryMinutes.length
  ) {
    return 'No retry attempts available'
  }

  const { jobs, total_count: count } = api(
    `actions/runs/${id}/attempts/${attempt}/jobs?per_page=100`
  )
  const failed = jobs.filter((job) => !['success', 'skipped'].includes(job.conclusion))
  if (jobs.length !== count || failed.length !== 1) return 'Other failed jobs or incomplete results'
  const [job] = failed
  if (
    !macJobs.has(job.name) ||
    !job.labels?.some((label) => label.startsWith('macos-')) ||
    !['cancelled', 'failure'].includes(job.conclusion) ||
    job.runner_id ||
    job.runner_name ||
    job.steps?.length !== 0 ||
    !Number.isSafeInteger(job.id) ||
    job.run_attempt !== attempt
  )
    return 'Not an unassigned macOS job'

  // 手动取消和后发取消也可能没有任何步骤，必须有 GitHub 的分配失败注解。
  const checkId = job.check_run_url?.match(/\/check-runs\/(\d+)$/)?.[1]
  if (!checkId) return 'Missing job check'
  const annotations = api(`check-runs/${checkId}/annotations?per_page=100`)
  if (
    !annotations.some(
      ({ annotation_level, message }) =>
        annotation_level === 'failure' && acquisitionFailure.test(message.trim())
    )
  )
    return 'No hosted runner allocation failure'

  // 等待前和写请求前分别核对，避免手动重跑、重复通知和新版本到达后再次启动旧任务。
  const eligible = () => {
    const live = latestRelease(api, id, tag)
    return (
      live?.status === 'completed' &&
      live.conclusion === 'failure' &&
      live.run_attempt === attempt &&
      live.head_sha === run.head_sha
    )
  }
  if (!eligible()) return 'Release superseded or already retried'
  const failedAt = Date.parse(run.updated_at)
  if (!Number.isFinite(failedAt)) return 'Missing completion time'
  const delay = retryMinutes[attempt - 1] * 60_000
  const remaining = Math.min(delay, failedAt + delay - Date.now())
  if (remaining > 0) {
    await wait(remaining)
    if (!eligible()) return 'Release superseded or retried during backoff'
  }
  api(`actions/jobs/${job.id}/rerun`, 'POST')
  return `Requested ${job.name} for ${tag}, retry ${attempt}/${retryMinutes.length}`
}

export function handleRetryEvent(api, event, wait) {
  // 已经失败的版本不会补发 completed 事件，手动接入时从 Release 工作流读取原始运行。
  const run = event.workflow_run ?? latestRelease(api, null, event.inputs?.tag)
  if (!run) return 'No current release for this tag'
  return retryMacAllocation(api, run, wait)
}

function githubApi(endpoint, method = 'GET') {
  const output = execFileSync(
    'gh',
    ['api', '--method', method, `repos/${process.env.GITHUB_REPOSITORY}/${endpoint}`],
    { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }
  )
  return output.trim() ? JSON.parse(output) : null
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === 'retry') {
    const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'))
    const result = await handleRetryEvent(githubApi, event, async (ms) => {
      process.stdout.write(
        `Waiting until ${new Date(Date.now() + ms).toISOString()} before rechecking release eligibility.\n`
      )
      await sleep(ms)
    })
    process.stdout.write(result + '\n')
  } else if (process.argv[2] === 'check') {
    checkReleaseRetry(githubApi, Number(process.env.GITHUB_RUN_ID), process.env.GITHUB_REF_NAME)
  } else {
    throw new Error('Expected retry or check')
  }
}
