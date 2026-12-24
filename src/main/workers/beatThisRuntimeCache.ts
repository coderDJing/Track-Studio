import fs from 'node:fs'
import path from 'node:path'
import type { BeatThisResolvedRuntime } from './beatThisRuntime'

const ENV_USER_DATA_DIR = 'FRKB_USER_DATA_DIR'
const ENV_BEAT_THIS_RUNTIME_CACHE = 'FRKB_BEAT_THIS_RUNTIME_CACHE'
const BEAT_THIS_RUNTIME_CACHE_FILE = 'beat-this-runtime-resolution.json'
const BEAT_THIS_RUNTIME_CACHE_VERSION = 3

export type CachedBeatThisResolvedRuntime = {
  version: number
  processId: number
  createdAt: number
  command: string
  args: string[]
  runtimeDir?: string
  selectedDevice: BeatThisResolvedRuntime['selectedDevice']
  selectedDeviceArg: string
  deviceName?: string
}

export const normalizeBeatThisFsPath = (value: string) => {
  const normalized = String(value || '').trim()
  return normalized ? path.normalize(normalized) : ''
}

const resolveBeatThisRuntimeCachePath = () => {
  const configuredPath = normalizeBeatThisFsPath(process.env[ENV_BEAT_THIS_RUNTIME_CACHE] || '')
  if (configuredPath) return configuredPath
  const userDataDir = normalizeBeatThisFsPath(process.env[ENV_USER_DATA_DIR] || '')
  if (!userDataDir) return ''
  return path.join(userDataDir, BEAT_THIS_RUNTIME_CACHE_FILE)
}

export const readBeatThisRuntimeCache = (): CachedBeatThisResolvedRuntime | null => {
  const cachePath = resolveBeatThisRuntimeCachePath()
  if (!cachePath || !fs.existsSync(cachePath)) return null
  try {
    const parsed = JSON.parse(
      fs.readFileSync(cachePath, 'utf8')
    ) as Partial<CachedBeatThisResolvedRuntime>
    const createdAt = Number(parsed.createdAt)
    if (parsed.version !== BEAT_THIS_RUNTIME_CACHE_VERSION) return null
    // Share a successful probe between workers, never across application restarts.
    if (parsed.processId !== process.pid) return null
    if (!Number.isFinite(createdAt) || createdAt < Date.now() - process.uptime() * 1000 - 1000) {
      return null
    }
    const command = normalizeBeatThisFsPath(String(parsed.command || ''))
    const args = Array.isArray(parsed.args) ? parsed.args.map((item) => String(item)) : []
    const selectedDevice = parsed.selectedDevice
    const selectedDeviceArg = String(parsed.selectedDeviceArg || '').trim()
    if (!command || !selectedDeviceArg) return null
    if (
      selectedDevice !== 'directml' &&
      selectedDevice !== 'cuda' &&
      selectedDevice !== 'xpu' &&
      selectedDevice !== 'mps' &&
      selectedDevice !== 'cpu' &&
      selectedDevice !== 'manual'
    ) {
      return null
    }
    return {
      version: BEAT_THIS_RUNTIME_CACHE_VERSION,
      processId: process.pid,
      createdAt,
      command,
      args,
      runtimeDir: normalizeBeatThisFsPath(String(parsed.runtimeDir || '')) || undefined,
      selectedDevice,
      selectedDeviceArg,
      deviceName: typeof parsed.deviceName === 'string' ? parsed.deviceName : undefined
    }
  } catch {
    return null
  }
}

export const removeBeatThisRuntimeCache = () => {
  const cachePath = resolveBeatThisRuntimeCachePath()
  if (!cachePath) return
  try {
    fs.rmSync(cachePath, { force: true })
  } catch {}
}

export const writeBeatThisRuntimeCache = (resolved: BeatThisResolvedRuntime) => {
  const cachePath = resolveBeatThisRuntimeCachePath()
  const command = normalizeBeatThisFsPath(resolved.candidate.command)
  if (!cachePath || !path.isAbsolute(command) || !fs.existsSync(command)) return
  const payload: CachedBeatThisResolvedRuntime = {
    version: BEAT_THIS_RUNTIME_CACHE_VERSION,
    processId: process.pid,
    createdAt: Date.now(),
    command,
    args: resolved.candidate.args.map((item) => String(item)),
    runtimeDir: normalizeBeatThisFsPath(resolved.candidate.runtimeDir || '') || undefined,
    selectedDevice: resolved.selectedDevice,
    selectedDeviceArg: resolved.selectedDeviceArg,
    deviceName: resolved.deviceName
  }
  try {
    fs.mkdirSync(path.dirname(cachePath), { recursive: true })
    fs.writeFileSync(cachePath, JSON.stringify(payload), 'utf8')
  } catch {}
}
