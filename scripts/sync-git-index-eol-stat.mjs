import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const BATCH_SIZE = 40
const MAX_BUFFER = 64 * 1024 * 1024
const REGULAR_FILE_MODES = new Set(['100644', '100755'])

const normalizePath = (targetPath) => targetPath.replace(/\\/g, '/')

const pathsReferToSameFile = (a, b) => {
  const normA = normalizePath(path.resolve(a))
  const normB = normalizePath(path.resolve(b))
  return process.platform === 'win32'
    ? normA.toLowerCase() === normB.toLowerCase()
    : normA === normB
}

const runGit = (args, { cwd, env }) =>
  execFileSync('git', args, {
    cwd,
    env,
    encoding: 'utf8',
    maxBuffer: MAX_BUFFER
  })

/**
 * 解析 `git diff-files --raw -z` 输出，仅保留普通文件且模式未变、状态为 M 的候选条目。
 * @param {string} output
 * @returns {Array<{ mode: string, oid: string, path: string }>}
 */
export const parseDiffFilesRawZ = (output) => {
  if (!output) return []
  const tokens = output.split('\0')
  const entries = []

  for (let i = 0; i + 1 < tokens.length; i += 2) {
    const meta = tokens[i]
    const filePath = tokens[i + 1]
    if (!meta || !filePath) continue

    const trimmedMeta = meta.startsWith(':') ? meta.slice(1) : meta
    const [srcMode, dstMode, srcOid, , status] = trimmedMeta.split(' ')
    if (
      status !== 'M' ||
      srcMode !== dstMode ||
      !REGULAR_FILE_MODES.has(srcMode) ||
      !srcOid ||
      /^0+$/.test(srcOid)
    ) {
      continue
    }

    entries.push({ mode: srcMode, oid: srcOid, path: filePath })
  }

  return entries
}

/**
 * 解析当前提交上下文中需要同步的 Git index 文件列表。
 * 常规提交只有活动 index；带路径提交（`git commit <file>`）时还会同时存在默认 `index.lock`。
 */
export const resolveTargetIndexFiles = ({ cwd = process.cwd(), env = process.env } = {}) => {
  const topLevelDir = runGit(['rev-parse', '--show-toplevel'], { cwd, env }).trim()
  const activeIndexRaw = env.GIT_INDEX_FILE
  if (!activeIndexRaw) {
    return { topLevelDir, indexFiles: [undefined] }
  }

  const activeIndexFile = path.resolve(cwd, activeIndexRaw)
  const indexFiles = [activeIndexFile]

  if (activeIndexFile.endsWith('.lock')) {
    const defaultIndexLock = path.resolve(
      runGit(['rev-parse', '--path-format=absolute', '--git-path', 'index.lock'], {
        cwd: topLevelDir,
        env
      }).trim()
    )
    if (
      !pathsReferToSameFile(activeIndexFile, defaultIndexLock) &&
      fs.existsSync(defaultIndexLock)
    ) {
      indexFiles.push(defaultIndexLock)
    }
  }

  return { topLevelDir, indexFiles }
}

const syncSingleIndexFile = ({ topLevelDir, indexFile, env }) => {
  const gitEnv = indexFile ? { ...env, GIT_INDEX_FILE: indexFile } : { ...env }

  const rawDiffFiles = runGit(['-c', 'core.quotepath=false', 'diff-files', '--raw', '-z'], {
    cwd: topLevelDir,
    env: gitEnv
  })
  const candidates = parseDiffFilesRawZ(rawDiffFiles)
  if (candidates.length === 0) return []

  const contentChangedOutput = runGit(
    ['-c', 'core.quotepath=false', 'diff', '--name-only', '-z', '--no-ext-diff', '--no-textconv'],
    { cwd: topLevelDir, env: gitEnv }
  )
  const contentChangedFiles = new Set(contentChangedOutput.split('\0').filter(Boolean))

  const staleStatFiles = []
  for (const entry of candidates) {
    if (contentChangedFiles.has(entry.path)) continue
    const absolutePath = path.join(topLevelDir, entry.path)
    if (!fs.existsSync(absolutePath)) continue

    const worktreeOid = runGit(['hash-object', `--path=${entry.path}`, '--', entry.path], {
      cwd: topLevelDir,
      env: gitEnv
    }).trim()
    if (worktreeOid === entry.oid) {
      staleStatFiles.push(entry.path)
    }
  }

  for (let i = 0; i < staleStatFiles.length; i += BATCH_SIZE) {
    runGit(['add', '--', ...staleStatFiles.slice(i, i + BATCH_SIZE)], {
      cwd: topLevelDir,
      env: gitEnv
    })
  }

  return staleStatFiles
}

/**
 * 同步因仅发生换行符规范化（如 lint-staged/Prettier 将 CRLF 转为 LF）而滞后的 Git index stat 缓存。
 * 仅处理工作区规范化后的 blob OID 与 index 完全一致、且无任何实际内容或权限变更的文件。
 */
export const syncGitIndexEolStat = ({ cwd = process.cwd(), env = process.env } = {}) => {
  const { topLevelDir, indexFiles } = resolveTargetIndexFiles({ cwd, env })
  const refreshedSet = new Set()

  for (const indexFile of indexFiles) {
    const refreshed = syncSingleIndexFile({ topLevelDir, indexFile, env })
    for (const file of refreshed) refreshedSet.add(file)
  }

  return {
    refreshedFiles: [...refreshedSet],
    checkedIndexCount: indexFiles.length
  }
}

const isMainModule = () => {
  if (!process.argv[1]) return false
  return pathsReferToSameFile(process.argv[1], fileURLToPath(import.meta.url))
}

if (isMainModule()) {
  syncGitIndexEolStat()
}
