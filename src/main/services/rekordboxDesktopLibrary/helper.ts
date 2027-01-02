import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import childProcess from 'node:child_process'
import { log } from '../../log'
import { registerChildProcess, terminateChildProcess } from '../childProcessRegistry'
import {
  probeInstalledRekordboxDesktopRuntime,
  resolveInstalledRekordboxDesktopRuntimeRootPath
} from '../rekordboxRuntimeInstalled'
import { rekordboxRuntimeEvents } from '../rekordboxRuntimeEvents'
import { buildPortablePythonLaunch } from '../rekordboxRuntimePythonLaunch'
import { resolveRekordboxRuntimePlatformKey } from '../../../shared/rekordboxRuntimeDownload'
import type {
  RekordboxDesktopHelperError,
  RekordboxDesktopHelperProgressPayload,
  RekordboxDesktopLibraryErrorCode
} from './types'

const ENV_RUNTIME_ROOT = 'FRKB_REKORDBOX_DESKTOP_RUNTIME_ROOT'
const ENV_PYTHON = 'FRKB_REKORDBOX_DESKTOP_PYTHON'
const ENV_BRIDGE = 'FRKB_REKORDBOX_DESKTOP_BRIDGE'

type RekordboxDesktopHelperCommand =
  | 'read-my-tags'
  | 'read-usb-sources'
  | 'probe'
  | 'probe-write'
  | 'load-tree'
  | 'load-playlist-tracks'
  | 'load-history'
  | 'create-empty-playlist'
  | 'move-playlist'
  | 'rename-playlist'
  | 'delete-playlist'
  | 'remove-playlist-tracks'
  | 'reorder-playlist-tracks'
  | 'create-playlist'
  | 'append-playlist'
  | 'append-existing-playlist-tracks'
  | 'create-folder'

type RekordboxDesktopHelperRequest<TPayload> = {
  command: RekordboxDesktopHelperCommand
  payload: TPayload
}

type RekordboxDesktopHelperResponse<TResult> =
  | {
      ok: true
      result: TResult
    }
  | {
      ok: false
      error?: RekordboxDesktopHelperError
    }

type RekordboxDesktopHelperProgressEvent = {
  event?: string
  payload?: RekordboxDesktopHelperProgressPayload
}

type RunRekordboxDesktopHelperOptions = {
  onProgress?: (payload: RekordboxDesktopHelperProgressPayload) => void
  timeoutMs?: number
}

type ResolvedPythonCommand = {
  command: string
  args: string[]
  runtimeSource: 'bundled' | 'env-python' | 'env-runtime-root' | 'installed'
  /** portable runtime 的 Python prefix（Windows 启动时会转扩展长度路径）。 */
  runtimeHome?: string
}

const BENIGN_STDERR_PATTERNS = [
  /pyrekordbox\.masterdb\.database:WARNING\s+-\s+Rekordbox is running!/i
]

const sanitizeHelperStderr = (stderr: string) =>
  String(stderr || '')
    .split(/\r?\n/g)
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => !BENIGN_STDERR_PATTERNS.some((pattern) => pattern.test(line)))
    .join('\n')

const normalizeFsPath = (value: string) => {
  const normalized = String(value || '').trim()
  return normalized ? path.normalize(normalized) : ''
}

const resolveDesktopRuntimePlatformDir = () =>
  resolveRekordboxRuntimePlatformKey(process.platform, process.arch) ?? ''

const resolveDevAppRootCandidates = () => {
  const candidates: string[] = []
  const seen = new Set<string>()

  const addCandidate = (candidate: string) => {
    const normalized = normalizeFsPath(candidate)
    if (!normalized || seen.has(normalized)) return
    seen.add(normalized)
    candidates.push(normalized)
  }

  addCandidate(process.cwd())
  try {
    addCandidate(app.getAppPath())
  } catch {}
  addCandidate(path.resolve(__dirname, '../../..'))
  addCandidate(path.resolve(__dirname, '../../../..'))

  return candidates
}

const resolveInstalledRuntimeRootPath = () => {
  try {
    return normalizeFsPath(resolveInstalledRekordboxDesktopRuntimeRootPath())
  } catch {
    return ''
  }
}

/** helper 读取的已安装 runtime 根目录（userData/rekordbox-desktop-runtime）。 */
export const resolveRekordboxDesktopInstalledRuntimeRootPath = () =>
  resolveInstalledRuntimeRootPath()

const resolveDefaultRuntimeRootPath = () => {
  if (app.isPackaged && typeof process.resourcesPath === 'string' && process.resourcesPath) {
    return path.join(process.resourcesPath, 'rekordboxDesktopRuntime')
  }
  const appRootCandidates = resolveDevAppRootCandidates()
  for (const appRoot of appRootCandidates) {
    const runtimeRoot = path.join(appRoot, 'vendor', 'rekordbox-desktop-runtime')
    if (fs.existsSync(runtimeRoot)) return runtimeRoot
  }
  return path.join(appRootCandidates[0] || process.cwd(), 'vendor', 'rekordbox-desktop-runtime')
}

const resolveRuntimeRootCandidates = () => {
  const candidates: string[] = []
  const seen = new Set<string>()
  const addCandidate = (candidate: string) => {
    const normalized = normalizeFsPath(candidate)
    if (!normalized || seen.has(normalized)) return
    seen.add(normalized)
    candidates.push(normalized)
  }

  addCandidate(process.env[ENV_RUNTIME_ROOT] || '')
  // 旧安装包里曾经内置过 runtime，升级用户仍可继续使用。
  // userData 下的按需安装目录走 installer 的 metadata 校验，避免误用残留半包。
  addCandidate(resolveDefaultRuntimeRootPath())
  return candidates
}

const resolveBundledRuntimeDir = () => {
  const platformDir = resolveDesktopRuntimePlatformDir()
  if (!platformDir) return ''
  for (const rootPath of resolveRuntimeRootCandidates()) {
    const runtimeDir = path.join(rootPath, platformDir, 'python')
    if (fs.existsSync(runtimeDir)) return runtimeDir
  }
  return path.join(resolveDefaultRuntimeRootPath(), platformDir, 'python')
}

const resolveBundledPythonPath = (runtimeDir: string) => {
  if (!runtimeDir) return ''
  if (process.platform === 'win32') {
    const rootPython = path.join(runtimeDir, 'python.exe')
    if (fs.existsSync(rootPython)) return rootPython
    const scriptsPython = path.join(runtimeDir, 'Scripts', 'python.exe')
    if (fs.existsSync(scriptsPython)) return scriptsPython
    return rootPython
  }
  const binPython3 = path.join(runtimeDir, 'bin', 'python3')
  if (fs.existsSync(binPython3)) return binPython3
  const binPython = path.join(runtimeDir, 'bin', 'python')
  if (fs.existsSync(binPython)) return binPython
  return binPython3
}

const resolveBridgeScriptCandidates = () => {
  const candidates: string[] = []
  const seen = new Set<string>()
  const addCandidate = (candidate: string) => {
    const normalized = normalizeFsPath(candidate)
    if (!normalized || seen.has(normalized)) return
    seen.add(normalized)
    candidates.push(normalized)
  }

  addCandidate(process.env[ENV_BRIDGE] || '')
  if (app.isPackaged) {
    addCandidate(
      path.join(
        process.resourcesPath,
        'app.asar.unpacked',
        'resources',
        'rekordboxDesktopLibrary',
        'bridge.py'
      )
    )
    addCandidate(path.join(process.resourcesPath, 'rekordboxDesktopLibrary', 'bridge.py'))
  } else {
    for (const appRoot of resolveDevAppRootCandidates()) {
      addCandidate(path.join(appRoot, 'resources', 'rekordboxDesktopLibrary', 'bridge.py'))
    }
  }
  return candidates
}

const resolveBridgeScriptPath = () => {
  const candidates = resolveBridgeScriptCandidates()
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate
  }
  return candidates[0] || ''
}

const resolveInstalledPythonPath = () => {
  try {
    const installed = probeInstalledRekordboxDesktopRuntime()
    if (!installed || !fs.existsSync(installed.pythonPath)) return ''
    return installed.pythonPath
  } catch {
    return ''
  }
}

/** 用户显式指定的 runtime root 优先于按需安装目录。 */
const resolveEnvRuntimeDir = () => {
  const rootPath = normalizeFsPath(process.env[ENV_RUNTIME_ROOT] || '')
  const platformDir = resolveDesktopRuntimePlatformDir()
  if (!rootPath || !platformDir) return ''
  const runtimeDir = path.join(rootPath, platformDir, 'python')
  return fs.existsSync(runtimeDir) ? runtimeDir : ''
}

const resolveEnvRuntimePythonPath = () => {
  const runtimeDir = resolveEnvRuntimeDir()
  if (!runtimeDir) return ''
  const pythonPath = resolveBundledPythonPath(runtimeDir)
  return pythonPath && fs.existsSync(pythonPath) ? pythonPath : ''
}

const resolvePythonCommand = (): ResolvedPythonCommand | null => {
  const envPython = normalizeFsPath(process.env[ENV_PYTHON] || '')
  if (envPython && fs.existsSync(envPython)) {
    return {
      command: envPython,
      args: [],
      runtimeSource: 'env-python'
    }
  }

  // 显式 FRKB_REKORDBOX_DESKTOP_RUNTIME_ROOT 必须压过已安装组件。
  const envRuntimePythonPath = resolveEnvRuntimePythonPath()
  if (envRuntimePythonPath) {
    return {
      command: envRuntimePythonPath,
      args: [],
      runtimeSource: 'env-runtime-root',
      runtimeHome: resolveEnvRuntimeDir()
    }
  }

  // 按需安装的组件：只接受 installer 本地校验通过的完整安装。
  const installedPythonPath = resolveInstalledPythonPath()
  if (installedPythonPath) {
    return {
      command: installedPythonPath,
      args: [],
      runtimeSource: 'installed',
      runtimeHome: path.dirname(installedPythonPath)
    }
  }

  const bundledRuntimeDir = resolveBundledRuntimeDir()
  const bundledPythonPath = resolveBundledPythonPath(bundledRuntimeDir)
  if (bundledPythonPath && fs.existsSync(bundledPythonPath)) {
    return {
      command: bundledPythonPath,
      args: [],
      runtimeSource: 'bundled',
      runtimeHome: bundledRuntimeDir
    }
  }

  // 绝不回退系统 python：缺失时让调用方拿到 PYTHON_RUNTIME_MISSING，由用户显式触发下载。
  return null
}

const createHelperError = (
  message: string,
  code: RekordboxDesktopLibraryErrorCode
): Error & RekordboxDesktopHelperError => {
  const error = new Error(message) as Error & RekordboxDesktopHelperError
  error.name = 'RekordboxDesktopLibraryError'
  error.code = code
  return error
}

// Human editing often pauses for more than a minute between writes. Keep the
// interpreter warm without keeping database sessions open between commands.
const HELPER_IDLE_TIMEOUT_MS = 5 * 60_000
const HELPER_PROBE_TIMEOUT_MS = 15_000
const HELPER_COMMAND_TIMEOUT_MS = 120_000

const resolveHelperCommandTimeout = (
  command: RekordboxDesktopHelperCommand,
  configuredTimeoutMs?: number
) => {
  if (Number.isFinite(configuredTimeoutMs) && Number(configuredTimeoutMs) > 0) {
    return Math.max(1_000, Math.round(Number(configuredTimeoutMs)))
  }
  return command === 'probe' || command === 'probe-write'
    ? HELPER_PROBE_TIMEOUT_MS
    : HELPER_COMMAND_TIMEOUT_MS
}

type HelperWaiter<TResult> = {
  command: RekordboxDesktopHelperCommand
  onProgress?: (payload: RekordboxDesktopHelperProgressPayload) => void
  resolve: (value: TResult) => void
  reject: (error: Error) => void
}

class RekordboxDesktopHelperSession {
  private child: childProcess.ChildProcessWithoutNullStreams | null = null
  private stdoutBuffer = ''
  private stderr = ''
  private waiter: HelperWaiter<unknown> | null = null
  private mutex = Promise.resolve()
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private unregisterChild: (() => void) | null = null

  async run<TResult, TPayload extends Record<string, unknown>>(
    command: RekordboxDesktopHelperCommand,
    payload: TPayload,
    options?: RunRekordboxDesktopHelperOptions
  ): Promise<TResult> {
    const previous = this.mutex
    let releaseMutex = () => {}
    this.mutex = new Promise<void>((resolve) => {
      releaseMutex = resolve
    })
    await previous
    this.clearIdle()
    try {
      return await this.runExclusive(command, payload, options)
    } finally {
      this.scheduleIdle()
      releaseMutex()
    }
  }

  private scheduleIdle() {
    this.clearIdle()
    this.idleTimer = setTimeout(() => {
      if (this.waiter) return
      this.destroyChild()
    }, HELPER_IDLE_TIMEOUT_MS)
    this.idleTimer.unref?.()
  }

  private clearIdle() {
    if (!this.idleTimer) return
    clearTimeout(this.idleTimer)
    this.idleTimer = null
  }

  private destroyChild() {
    const child = this.child
    this.child = null
    this.stdoutBuffer = ''
    this.stderr = ''
    this.unregisterChild?.()
    this.unregisterChild = null
    if (!child) return
    terminateChildProcess(child, 'rekordbox-desktop:persistent')
  }

  /** 丢弃当前解释器进程：安装完成或运行时路径变化后必须重新解析。 */
  reset() {
    this.failWaiter(createHelperError('Rekordbox Desktop helper 已重置。', 'HELPER_RUNTIME_ERROR'))
    this.clearIdle()
    this.destroyChild()
  }

  private failWaiter(error: Error) {
    const waiter = this.waiter
    this.waiter = null
    waiter?.reject(error)
  }

  private ensureChild() {
    if (this.child && this.child.exitCode === null && !this.child.killed) {
      return this.child
    }

    const pythonCommand = resolvePythonCommand()
    if (!pythonCommand) {
      throw createHelperError(
        '未找到 Rekordbox Desktop Runtime 的 Python 运行时。',
        'PYTHON_RUNTIME_MISSING'
      )
    }

    const bridgePath = resolveBridgeScriptPath()
    if (!bridgePath || !fs.existsSync(bridgePath)) {
      throw createHelperError(
        `未找到 Rekordbox Desktop bridge: ${bridgePath || '<empty>'}`,
        'BRIDGE_SCRIPT_MISSING'
      )
    }

    this.destroyChild()
    const isPortableRuntime = pythonCommand.runtimeSource !== 'env-python'
    const launch = isPortableRuntime
      ? buildPortablePythonLaunch(pythonCommand.command, pythonCommand.runtimeHome ?? '')
      : { command: pythonCommand.command, pythonHome: '' }
    const childEnv: NodeJS.ProcessEnv = {
      ...process.env,
      PYTHONUTF8: '1',
      PYTHONIOENCODING: 'utf-8',
      PYTHONUNBUFFERED: '1'
    }
    if (isPortableRuntime) {
      // 自带/按需安装的 runtime 固定到本包 prefix：隔离用户 site 与外部 PYTHONPATH，
      // Windows 深目录下 PYTHONHOME 使用扩展长度路径，避免 DLL LoadLibrary 超 MAX_PATH。
      childEnv.PYTHONHOME = launch.pythonHome
      childEnv.PYTHONPATH = ''
      childEnv.PYTHONNOUSERSITE = '1'
    }
    const child = childProcess.spawn(
      launch.command,
      [...pythonCommand.args, bridgePath, '--persistent'],
      {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: childEnv
      }
    )
    this.child = child
    this.unregisterChild = registerChildProcess(child, 'rekordbox-desktop:persistent')

    child.stdout.on('data', (chunk) => {
      this.stdoutBuffer += chunk.toString()
      this.consumeStdoutBuffer()
    })
    child.stderr.on('data', (chunk) => {
      this.stderr += chunk.toString()
    })
    child.stdin.on('error', () => {})
    child.on('error', (error) => {
      if (this.child !== child) return
      this.child = null
      this.failWaiter(
        createHelperError(
          `启动 Rekordbox Desktop helper 失败: ${error instanceof Error ? error.message : String(error || '')}`,
          'HELPER_RUNTIME_ERROR'
        )
      )
    })
    child.on('close', (code) => {
      if (this.child === child) {
        this.child = null
        this.unregisterChild = null
      }
      const sanitizedStderr = sanitizeHelperStderr(this.stderr.trim())
      this.stderr = ''
      this.stdoutBuffer = ''
      if (!this.waiter) return
      this.failWaiter(
        createHelperError(
          sanitizedStderr || `Rekordbox Desktop helper 意外退出（exit=${String(code ?? '')}）。`,
          'HELPER_PROTOCOL_ERROR'
        )
      )
    })
    return child
  }

  private consumeStdoutBuffer() {
    const normalizedBuffer = this.stdoutBuffer.replace(/\r\n/g, '\n')
    const segments = normalizedBuffer.split('\n')
    this.stdoutBuffer = segments.pop() || ''
    for (const segment of segments) {
      const trimmed = String(segment || '').trim()
      if (!trimmed) continue
      try {
        const parsed = JSON.parse(trimmed) as unknown
        this.handleParsedStdoutObject(parsed, trimmed)
      } catch {
        this.stdoutBuffer = trimmed
        return
      }
    }
  }

  private handleParsedStdoutObject(value: unknown, rawLine: string) {
    if (!value || typeof value !== 'object') return
    const waiter = this.waiter
    const maybeEvent = value as RekordboxDesktopHelperProgressEvent
    if (maybeEvent.event === 'progress' && maybeEvent.payload) {
      try {
        waiter?.onProgress?.(maybeEvent.payload)
      } catch (error) {
        log.error('[rekordbox-desktop-library] helper progress callback failed', {
          command: waiter?.command,
          error
        })
      }
      return
    }

    const maybeResponse = value as RekordboxDesktopHelperResponse<unknown>
    if (typeof maybeResponse.ok !== 'boolean') {
      log.error('[rekordbox-desktop-library] helper returned unexpected event', {
        command: waiter?.command,
        stdout: rawLine
      })
      return
    }
    if (!waiter) return
    this.waiter = null
    if (!maybeResponse.ok) {
      const helperError = maybeResponse.error
      waiter.reject(
        createHelperError(
          helperError?.message ||
            sanitizeHelperStderr(this.stderr.trim()) ||
            'Rekordbox Desktop helper 执行失败。',
          (helperError?.code || 'HELPER_RUNTIME_ERROR') as RekordboxDesktopLibraryErrorCode
        )
      )
      return
    }
    waiter.resolve(maybeResponse.result)
  }

  private runExclusive<TResult, TPayload extends Record<string, unknown>>(
    command: RekordboxDesktopHelperCommand,
    payload: TPayload,
    options?: RunRekordboxDesktopHelperOptions
  ): Promise<TResult> {
    const child = this.ensureChild()
    this.stderr = ''
    const request: RekordboxDesktopHelperRequest<TPayload> = { command, payload }
    return new Promise<TResult>((resolve, reject) => {
      const timeoutMs = resolveHelperCommandTimeout(command, options?.timeoutMs)
      const timeout = setTimeout(() => {
        if (!this.waiter || this.waiter.command !== command) return
        this.waiter = null
        reject(
          createHelperError(
            `Rekordbox Desktop helper 执行超时（command=${command}, timeoutMs=${timeoutMs}）。`,
            'HELPER_RUNTIME_ERROR'
          )
        )
        this.destroyChild()
      }, timeoutMs)
      timeout.unref?.()
      const clearCommandTimeout = () => clearTimeout(timeout)
      this.waiter = {
        command,
        onProgress: options?.onProgress,
        resolve: ((value: unknown) => {
          clearCommandTimeout()
          resolve(value as TResult)
        }) as (value: unknown) => void,
        reject: (error) => {
          clearCommandTimeout()
          reject(error)
        }
      }
      try {
        child.stdin.write(`${JSON.stringify(request)}\n`)
      } catch (error) {
        this.waiter = null
        clearCommandTimeout()
        reject(
          createHelperError(
            `写入 Rekordbox Desktop helper 失败: ${error instanceof Error ? error.message : String(error || '')}`,
            'HELPER_RUNTIME_ERROR'
          )
        )
      }
    })
  }
}

const helperSession = new RekordboxDesktopHelperSession()

// 运行时刚安装/替换后，不能继续复用旧的缺失缓存或已损坏的子进程。
rekordboxRuntimeEvents.on('installed', () => {
  helperSession.reset()
})

export const resetRekordboxDesktopHelperRuntime = () => {
  helperSession.reset()
}

export async function runRekordboxDesktopHelper<TResult, TPayload extends Record<string, unknown>>(
  command: RekordboxDesktopHelperCommand,
  payload: TPayload,
  options?: RunRekordboxDesktopHelperOptions
): Promise<TResult> {
  if (!resolveRekordboxRuntimePlatformKey(process.platform, process.arch)) {
    throw createHelperError('当前平台暂不支持 Rekordbox 库。', 'UNSUPPORTED_PLATFORM')
  }
  const readCommands: RekordboxDesktopHelperCommand[] = [
    'read-my-tags',
    'read-usb-sources',
    'probe',
    'probe-write',
    'load-tree',
    'load-playlist-tracks',
    'load-history'
  ]
  const request = readCommands.includes(command) ? payload : { ...payload, allowRunning: true }
  return await helperSession.run(command, request, options)
}
