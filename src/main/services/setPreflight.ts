import path from 'node:path'
import { getLibraryDb } from '../libraryDb'
import { isNeteasePendingPath } from '../../shared/netease'
import { isQqPendingPath } from '../../shared/qqMusic'
import { mainFilePathKey } from '../filePathComparison'
import { resolveSetItemAbsPath } from './setCustody'
import { resolveBundledFfmpegPath, ensureExecutableOnMac } from '../ffmpeg'
import { checkSetAudio } from './setAudioCheck'
import type {
  SetAudioProblem,
  SetPreflightProgress,
  SetPreflightIssue
} from '../../shared/setPreflight'

export async function runSetPreflight(
  uuid: string,
  runId: string,
  signal: AbortSignal,
  publish: (progress: SetPreflightProgress) => void
) {
  const db = getLibraryDb()
  if (!db?.prepare("SELECT 1 FROM library_nodes WHERE uuid=? AND node_type='setList'").get(uuid))
    throw Error('SET unavailable')
  const items = db
    .prepare(
      `SELECT id,file_path AS file,
    CASE WHEN json_valid(analysis_json) THEN json_extract(analysis_json,'$.title') END AS title
    FROM set_items WHERE playlist_uuid=? ORDER BY sort_order,created_at_ms,id`
    )
    .all(uuid) as { id: string; file: string; title: unknown }[]
  const executable = resolveBundledFfmpegPath()
  await ensureExecutableOnMac(executable)
  const results = new Map<string, SetAudioProblem | null>()
  const total = items.length
  const issues: SetPreflightIssue[] = []
  let checked = 0
  for (const item of items) {
    signal.throwIfAborted()
    const name =
      typeof item.title === 'string' && item.title.trim() ? item.title : path.basename(item.file)
    publish({ runId, total, checked, name })
    let problem: SetAudioProblem | null
    if (isQqPendingPath(item.file) || isNeteasePendingPath(item.file)) {
      problem = { kind: 'pending' }
    } else {
      const file = resolveSetItemAbsPath(item.file)
      const key = mainFilePathKey(file)
      const cached = results.get(key)
      problem = cached === undefined ? await checkSetAudio(executable, file, signal) : cached
      results.set(key, problem)
    }
    checked++
    const issue = problem ? { ...problem, name, itemId: item.id, position: checked } : undefined
    if (issue) issues.push(issue)
    publish({ runId, total, checked, name, issue })
  }
  return { total, issues }
}
