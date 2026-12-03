import { resolveFingerprintMode } from '../shared/fingerprints'
import { randomUUID } from 'node:crypto'
import store from './store'
import { IDir, md5 } from '../types/globals'
import fs = require('fs-extra')
import path = require('path')
import os = require('os')
import type { AudioFileResult, ProcessProgress } from 'rust_package'
import { BrowserWindow, ipcMain, session } from 'electron'
import {
  ensureLibraryTreeBaseline,
  loadLibraryNodes,
  syncLibraryTreeFromDisk
} from './libraryTreeDb'
import { pruneOrphanedSongListCaches } from './services/cacheMaintenance'
import { getMixtapeProjectStemConfig } from './mixtapeDb'
import { CORE_KEYS, ensureEnglishCoreLibraries, getCoreFsDirName } from './coreLibraries'
import { attachNeteaseSubtree } from './netease/tree'
import { isENOSPCError } from './nodeErrorUtils'

export { ensureEnglishCoreLibraries, getCoreFsDirName } from './coreLibraries'
export { isENOSPCError } from './nodeErrorUtils'
export { operateHiddenFile } from './services/hiddenFileOperation'

const MAIN_PROCESS_LIBRARY_VIEW_YIELD_EVERY = 256
const yieldToMainProcess = () => new Promise<void>((resolve) => setImmediate(resolve))

interface SongsAnalyseResult {
  songsAnalyseResult: md5[]
  errorSongsAnalyseResult: md5[]
}

type RustHashBinding = {
  calculateAudioHashesWithProgress: (
    songFilePaths: string[],
    progressCallback: (err: Error | null, progress: ProcessProgress) => void
  ) => Promise<AudioFileResult[]>
  calculateFileHashesWithProgress: (
    songFilePaths: string[],
    progressCallback: (err: Error | null, progress: ProcessProgress) => void
  ) => Promise<AudioFileResult[]>
}

function loadRustHashBinding(): RustHashBinding {
  const binding = require('rust_package') as Partial<RustHashBinding>
  if (
    typeof binding.calculateAudioHashesWithProgress !== 'function' ||
    typeof binding.calculateFileHashesWithProgress !== 'function'
  ) {
    throw new Error('rust_package hash functions unavailable')
  }
  return binding as RustHashBinding
}

export function mapRendererPathToFsPath(rendererPath: string): string {
  // 将渲染层路径中的英文核心库名替换为实际物理目录名
  let p = rendererPath
  for (const enName of CORE_KEYS) {
    const fsName = getCoreFsDirName(enName)
    p = p.replace(new RegExp(`(^|/)${enName}(/|$)`), `$1${fsName}$2`)
  }
  return p
}

type LibraryPathResolution = {
  mappedPath: string
  absPath: string
}

type ResolveLibraryPathOptions = {
  allowRoot?: boolean
}

const getDatabaseRootForLibraryPath = () => {
  const databaseRoot = String(store.databaseDir || '')
  if (!databaseRoot) {
    throw new Error('library database root is not configured')
  }
  return path.resolve(databaseRoot)
}

const isPathInsideRoot = (rootDir: string, targetPath: string, allowRoot: boolean) => {
  const relative = path.relative(rootDir, targetPath)
  if (!relative) return allowRoot
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
}

export function resolveLibraryPath(
  rendererPath: string,
  options: ResolveLibraryPathOptions = {}
): LibraryPathResolution {
  const rootDir = getDatabaseRootForLibraryPath()
  const mappedInput = mapRendererPathToFsPath(String(rendererPath || ''))
  if (!mappedInput) {
    throw new Error('library path is empty')
  }
  if (path.isAbsolute(mappedInput)) {
    throw new Error('library path must be relative')
  }

  const absPath = path.resolve(rootDir, mappedInput)
  if (!isPathInsideRoot(rootDir, absPath, !!options.allowRoot)) {
    throw new Error('library path is outside database root')
  }

  return {
    mappedPath: path.relative(rootDir, absPath) || '.',
    absPath
  }
}

export function resolveLibraryChildPath(parentAbsPath: string, childName: string): string {
  const rootDir = getDatabaseRootForLibraryPath()
  const parentPath = path.resolve(parentAbsPath)
  const name = String(childName || '')
  if (!name) {
    throw new Error('library child path is empty')
  }
  if (path.isAbsolute(name) || name.includes('/') || name.includes('\\')) {
    throw new Error('library child path must be a direct child name')
  }
  if (!isPathInsideRoot(rootDir, parentPath, true)) {
    throw new Error('library parent path is outside database root')
  }

  const absPath = path.resolve(parentPath, name)
  if (!isPathInsideRoot(parentPath, absPath, false) || !isPathInsideRoot(rootDir, absPath, false)) {
    throw new Error('library child path is outside database root')
  }
  return absPath
}

export async function getSongsAnalyseResult(
  songFilePaths: string[],
  processFunc: (processed: number) => void,
  mode = resolveFingerprintMode(store.settingConfig?.fingerprintMode)
): Promise<SongsAnalyseResult> {
  function progressCallback(err: Error | null, progress: ProcessProgress) {
    if (!err && progress) {
      processFunc(progress.processed)
    }
  }
  const { calculateAudioHashesWithProgress, calculateFileHashesWithProgress } =
    loadRustHashBinding()
  let results: AudioFileResult[]
  if (mode === 'file') {
    results = await calculateFileHashesWithProgress(songFilePaths, progressCallback)
  } else {
    results = await calculateAudioHashesWithProgress(songFilePaths, progressCallback)
  }
  const songsAnalyseResult: md5[] = []
  const errorSongsAnalyseResult: md5[] = []

  for (let item of results) {
    const common: md5 = {
      sha256_Hash: item.sha256Hash,
      file_path: item.filePath,
      error: item.error
    }

    if (item.sha256Hash === 'error') {
      errorSongsAnalyseResult.push(common)
      continue
    }

    songsAnalyseResult.push(common)
  }

  return { songsAnalyseResult, errorSongsAnalyseResult }
}
//获取整个库的树结构
export async function getLibrary(options: { skipSync?: boolean; skipPreparation?: boolean } = {}) {
  const rootDir = store.databaseDir
  if (!rootDir) {
    return { uuid: 'library_root_missing', type: 'root', dirName: 'library', children: [] }
  }
  if (!options.skipPreparation) {
    // 先确保核心库英文化（若失败则回退中文），同时建立英文->FS 名的映射
    await ensureEnglishCoreLibraries(rootDir)
  }
  // 已有曲库不会走空库初始化，这里仍要补上后来新增的核心库（如网易云），否则树里没有入口
  await ensureLibraryTreeBaseline(rootDir, {
    coreDirNames: {
      FilterLibrary: getCoreFsDirName('FilterLibrary'),
      CuratedLibrary: getCoreFsDirName('CuratedLibrary'),
      SetLibrary: getCoreFsDirName('SetLibrary'),
      MixtapeLibrary: getCoreFsDirName('MixtapeLibrary'),
      RecordingLibrary: getCoreFsDirName('RecordingLibrary'),
      RecycleBin: getCoreFsDirName('RecycleBin'),
      NeteaseLibrary: getCoreFsDirName('NeteaseLibrary')
    }
  })
  if (!options.skipSync) {
    const result = await syncLibraryTreeFromDisk(rootDir, {
      coreDirNames: {
        FilterLibrary: getCoreFsDirName('FilterLibrary'),
        CuratedLibrary: getCoreFsDirName('CuratedLibrary'),
        SetLibrary: getCoreFsDirName('SetLibrary'),
        MixtapeLibrary: getCoreFsDirName('MixtapeLibrary'),
        RecordingLibrary: getCoreFsDirName('RecordingLibrary'),
        RecycleBin: getCoreFsDirName('RecycleBin'),
        NeteaseLibrary: getCoreFsDirName('NeteaseLibrary')
      },
      audioExtensions: store.settingConfig?.audioExt
    })
    if (result.complete) await pruneOrphanedSongListCaches(rootDir)
  }

  const rows = loadLibraryNodes(rootDir) || []
  if (rows.length === 0) {
    return { uuid: 'library_root_missing', type: 'root', dirName: 'library', children: [] }
  }

  const fsToRenderer = new Map<string, string>([
    [getCoreFsDirName('FilterLibrary'), 'FilterLibrary'],
    [getCoreFsDirName('CuratedLibrary'), 'CuratedLibrary'],
    [getCoreFsDirName('SetLibrary'), 'SetLibrary'],
    [getCoreFsDirName('RecycleBin'), 'RecycleBin'],
    [getCoreFsDirName('RecordingLibrary'), 'RecordingLibrary'],
    [getCoreFsDirName('MixtapeLibrary'), 'MixtapeLibrary'],
    [getCoreFsDirName('NeteaseLibrary'), 'NeteaseLibrary']
  ])

  const nodeMap = new Map<string, IDir>()
  let rootNode: IDir | null = null

  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    if (rowIndex > 0 && rowIndex % MAIN_PROCESS_LIBRARY_VIEW_YIELD_EVERY === 0) {
      await yieldToMainProcess()
    }
    const row = rows[rowIndex]
    let dirName = row.dirName
    if (row.nodeType === 'library') {
      const mapped = fsToRenderer.get(dirName)
      if (mapped) dirName = mapped
    }
    const node: IDir = {
      uuid: row.uuid,
      type: row.nodeType,
      dirName
    }
    if (row.nodeType === 'mixtapeList') {
      const stemConfig = getMixtapeProjectStemConfig(row.uuid)
      node.mixMode = stemConfig.mixMode
      node.stemProfile = stemConfig.stemProfile
    }
    if (row.order !== null) node.order = row.order
    nodeMap.set(row.uuid, node)
  }

  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    if (rowIndex > 0 && rowIndex % MAIN_PROCESS_LIBRARY_VIEW_YIELD_EVERY === 0) {
      await yieldToMainProcess()
    }
    const row = rows[rowIndex]
    const node = nodeMap.get(row.uuid)
    if (!node) continue
    if (row.parentUuid) {
      const parent = nodeMap.get(row.parentUuid)
      if (parent) {
        if (!parent.children) parent.children = []
        parent.children.push(node)
      }
    } else if (!rootNode) {
      rootNode = node
    }
  }

  const resolvedRoot: IDir = rootNode ??
    nodeMap.values().next().value ?? {
      uuid: 'library_root_missing',
      type: 'root',
      dirName: 'library',
      children: []
    }

  const sortQueue: IDir[] = [resolvedRoot]
  for (let nodeIndex = 0; nodeIndex < sortQueue.length; nodeIndex += 1) {
    if (nodeIndex > 0 && nodeIndex % MAIN_PROCESS_LIBRARY_VIEW_YIELD_EVERY === 0) {
      await yieldToMainProcess()
    }
    const node = sortQueue[nodeIndex]
    if (!node.children || node.children.length === 0) continue
    node.children.sort((a, b) => {
      if (a.order === undefined || b.order === undefined) return 0
      return a.order - b.order
    })
    sortQueue.push(...node.children)
  }

  if (!resolvedRoot.children) resolvedRoot.children = []
  // 网易云音乐库是虚拟结构：歌单没有磁盘目录，写进 library_nodes 会被后台对账清掉，
  // 所以在返回前注入。未登录时子节点为空，节点本身照常显示。
  attachNeteaseSubtree(resolvedRoot as unknown as Parameters<typeof attachNeteaseSubtree>[0])
  return resolvedRoot
}

export const collectFilesWithExtensions = async (
  dir: string,
  extensions: string[] = [],
  options?: {
    throwOnError?: boolean
    signal?: AbortSignal
    onError?: (filePath: string, error: unknown) => void
  }
) => {
  if (options?.signal?.aborted) return []
  let files: string[] = []
  try {
    const stats = await fs.stat(dir)

    if (stats.isFile()) {
      const ext = path.extname(dir).toLowerCase()
      if (extensions.includes(ext)) {
        return [dir]
      } else {
        return []
      }
    }

    // 读取目录中的文件和子目录
    const directoryEntries = await fs.readdir(dir, { withFileTypes: true })

    for (const entry of directoryEntries) {
      if (options?.signal?.aborted) break
      const fullPath = path.join(dir, entry.name)

      // 如果是文件，检查扩展名
      if (entry.isFile()) {
        const ext = path.extname(fullPath).toLowerCase()
        if (extensions.includes(ext)) {
          files.push(fullPath)
        }
      } else if (entry.isDirectory()) {
        // 如果是目录，递归调用
        const subFiles = await collectFilesWithExtensions(fullPath, extensions, options)
        files = files.concat(subFiles)
      }
    }

    return files
  } catch (error) {
    if (options?.onError) options.onError(dir, error)
    else if (options?.throwOnError) throw error
    return []
  }
}

export async function moveOrCopyItemWithCheckIsExist(
  src: string,
  targetPath: string,
  isMove: boolean
) {
  const isRetryableLock = (error: unknown): boolean => {
    const code = String((error as { code?: unknown })?.code || '')
    return code === 'EBUSY' || code === 'EPERM' || code === 'EACCES' || code === 'EAGAIN'
  }
  let dest = targetPath
  if (await fs.pathExists(targetPath)) {
    let counter = 1
    const baseName = path.basename(targetPath, path.extname(targetPath))
    const extension = path.extname(targetPath)
    const directory = path.dirname(targetPath)
    let newFileName = `${baseName}(${counter})${extension}`
    while (await fs.pathExists(path.join(directory, newFileName))) {
      counter++
      newFileName = `${baseName}(${counter})${extension}`
    }
    dest = path.join(directory, newFileName)
  }
  let lastError: unknown
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      if (isMove) await fs.move(src, dest)
      else await fs.copy(src, dest)
      return dest
    } catch (error) {
      lastError = error
      if (!isRetryableLock(error) || attempt === 5) throw error
      await new Promise((resolve) => setTimeout(resolve, 40 * (attempt + 1)))
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError || 'move failed'))
}

type InterruptedDecision = 'resume' | 'cancel'

export async function runWithConcurrency<T>(
  tasks: Array<() => Promise<T>>,
  options: {
    concurrency?: number
    onProgress?: (done: number, total: number) => void
    onInterrupted?: (payload: {
      total: number
      done: number
      running: number
      pending: number
      successSoFar: number
      failedSoFar: number
    }) => Promise<InterruptedDecision>
    stopOnENOSPC?: boolean
    yieldEvery?: number
  } = {}
): Promise<{
  results: Array<T | Error>
  success: number
  failed: number
  hasENOSPC: boolean
  skipped: number
}> {
  const concurrency = Math.max(1, Math.min(16, options.concurrency ?? 16))
  const yieldEvery = Math.max(0, Math.floor(options.yieldEvery ?? 0))
  const total = tasks.length
  const results: Array<T | Error> = new Array(total)
  let nextIndex = 0
  let inFlight = 0
  let completed = 0
  let hasENOSPC = false
  let cancelled = false
  let decision: Promise<InterruptedDecision> | undefined
  const retryQueue: number[] = []

  async function worker() {
    while (!cancelled) {
      while (decision) {
        if ((await decision) !== 'resume') return
      }
      const idx = retryQueue.shift() ?? nextIndex++
      if (idx >= total) return
      inFlight++
      try {
        const value = await tasks[idx]()
        results[idx] = value === undefined ? (true as unknown as T) : value
      } catch (error) {
        if (isENOSPCError(error)) {
          hasENOSPC = true
          if (!cancelled && options.stopOnENOSPC !== false && options.onInterrupted) {
            decision ??= options
              .onInterrupted({
                total,
                done: completed,
                running: inFlight,
                pending: total - completed - inFlight,
                successSoFar: results.filter((r) => r !== undefined && !(r instanceof Error))
                  .length,
                failedSoFar: results.filter((r) => r instanceof Error).length
              })
              .then((choice) => {
                cancelled = choice !== 'resume'
                decision = undefined
                return choice
              })
            if ((await decision) === 'resume') {
              retryQueue.push(idx)
              continue
            }
          }
        }
        results[idx] = error instanceof Error ? error : new Error(String(error))
      } finally {
        inFlight--
      }
      completed++
      options.onProgress?.(completed, total)
      if (yieldEvery > 0 && completed % yieldEvery === 0) {
        await new Promise<void>((resolve) => setImmediate(resolve))
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, total) }, () => worker())
  await Promise.all(workers)

  const failed = results.filter((r) => r instanceof Error).length
  const success = results.filter((r) => r !== undefined && !(r instanceof Error)).length
  return { results, success, failed, hasENOSPC, skipped: total - success - failed }
}

// ===== 用户交互：等待渲染层对中断批处理的决策（resume / cancel） =====
const fileOpControllers = new Map<string, (decision: InterruptedDecision) => void>()
let fileOpIpcRegistered = false

export function waitForUserDecision(
  win: BrowserWindow | null,
  batchId: string,
  context: string,
  payload: { total: number; done: number; running: number; pending: number }
): Promise<InterruptedDecision> {
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return Promise.resolve('cancel')
  if (!fileOpIpcRegistered) {
    ipcMain.on('file-op-control', (_e, data: { batchId: string; action: InterruptedDecision }) => {
      const resolve = fileOpControllers.get(data?.batchId)
      if (resolve) {
        resolve(data.action)
      }
    })
    fileOpIpcRegistered = true
  }
  return new Promise<InterruptedDecision>((resolve, reject) => {
    const decisionId = `${batchId}:${randomUUID()}`
    const contents = win.webContents
    const cleanup = () => {
      fileOpControllers.delete(decisionId)
      contents.removeListener('did-navigate', cancel)
      contents.removeListener('destroyed', cancel)
      contents.removeListener('render-process-gone', cancel)
    }
    const finish = (decision: InterruptedDecision) => {
      cleanup()
      resolve(decision)
    }
    const cancel = () => finish('cancel')
    fileOpControllers.set(decisionId, finish)
    contents.once('did-navigate', cancel)
    contents.once('destroyed', cancel)
    contents.once('render-process-gone', cancel)
    try {
      contents.send('file-op-interrupted', { ...payload, batchId: decisionId, context })
    } catch (error) {
      cleanup()
      reject(error)
    }
  })
}

const normalizeProxyUrl = (proxyUrl: string, scheme = 'http') => {
  const normalized = String(proxyUrl || '').trim()
  if (!normalized) return ''
  if (/^[a-z]+:\/\//i.test(normalized)) return normalized
  return `${scheme}://${normalized}`
}

const parseResolvedProxyRules = (proxyRules: string): string => {
  const rules = String(proxyRules || '')
    .split(';')
    .map((item) => item.trim())
    .filter(Boolean)
  for (const rule of rules) {
    const match = rule.match(/^(PROXY|HTTP|HTTPS)\s+(.+)$/i)
    if (!match) continue
    const protocol = match[1].toUpperCase()
    const target = match[2].trim()
    if (!target) continue
    return normalizeProxyUrl(target, protocol === 'HTTPS' ? 'https' : 'http')
  }
  return ''
}

/**
 * Detect system proxy settings
 * Returns proxy URL (e.g., "http://127.0.0.1:7890") or empty string if not configured
 */
export async function getSystemProxy(): Promise<string> {
  // First check environment variables (highest priority)
  const envProxy = process.env.HTTPS_PROXY || process.env.HTTP_PROXY || ''
  if (envProxy) {
    return envProxy
  }

  // Chromium session proxy supports PAC / system proxy on macOS and other platforms
  try {
    const resolvedProxy = await session.defaultSession.resolveProxy('https://github.com/')
    const normalizedProxy = parseResolvedProxyRules(resolvedProxy)
    if (normalizedProxy) {
      return normalizedProxy
    }
  } catch {
    // Ignore and fall back to platform-specific probing
  }

  // On Windows, read from registry
  if (os.platform() === 'win32') {
    const { exec } = require('child_process')
    const { promisify } = require('util')
    const execAsync = promisify(exec)

    try {
      // Check if proxy is enabled
      const enableResult = await execAsync(
        'reg query "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings" /v ProxyEnable',
        { encoding: 'utf8' }
      )
      const enableMatch = enableResult.stdout.match(/ProxyEnable\s+REG_DWORD\s+0x(\d+)/)
      const proxyEnabled = enableMatch && parseInt(enableMatch[1], 16) === 1

      if (!proxyEnabled) {
        return ''
      }

      // Get proxy server address
      const serverResult = await execAsync(
        'reg query "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings" /v ProxyServer',
        { encoding: 'utf8' }
      )
      const serverMatch = serverResult.stdout.match(/ProxyServer\s+REG_SZ\s+(.+)/)
      if (serverMatch && serverMatch[1]) {
        const proxyServer = serverMatch[1].trim()
        // Handle different proxy formats
        // Format: "127.0.0.1:7890" or "http=127.0.0.1:7890;https=127.0.0.1:7890"
        if (proxyServer.includes('=')) {
          // Multiple protocols specified, extract https or http
          const parts = proxyServer.split(';')
          for (const part of parts) {
            if (part.startsWith('https=')) {
              const addr = part.substring(6)
              return normalizeProxyUrl(addr)
            }
          }
          for (const part of parts) {
            if (part.startsWith('http=')) {
              const addr = part.substring(5)
              return normalizeProxyUrl(addr)
            }
          }
        }
        // Simple format: "127.0.0.1:7890"
        return normalizeProxyUrl(proxyServer)
      }
    } catch {
      // Registry read failed, return empty
    }
  }

  return ''
}

export function getCurrentTimeYYYYMMDDHHMMSSSSS() {
  let now = new Date()

  let year = now.getFullYear()
  let month = now.getMonth() + 1 // 月份是从0开始的
  let day = now.getDate()
  let hour = now.getHours()
  let minute = now.getMinutes()
  let second = now.getSeconds()
  let millisecond = now.getMilliseconds()

  // 格式化月份、‌日期、‌小时、‌分钟、‌秒和毫秒
  let monthStr = month < 10 ? '0' + month : month
  let dayStr = day < 10 ? '0' + day : day
  let hourStr = hour < 10 ? '0' + hour : hour
  let minuteStr = minute < 10 ? '0' + minute : minute
  let secondStr = second < 10 ? '0' + second : second
  let millisecondStr =
    millisecond < 100 ? (millisecond < 10 ? '00' + millisecond : '0' + millisecond) : millisecond

  return (
    year +
    '' +
    monthStr +
    '' +
    dayStr +
    '' +
    hourStr +
    '' +
    minuteStr +
    '' +
    secondStr +
    '' +
    millisecondStr
  )
}
