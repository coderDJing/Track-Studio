import path = require('path')
import os = require('os')
import type { WebContents } from 'electron'
import { log } from '../log'
import mainWindow from '../window/mainWindow'
import store from '../store'

const externalOpenQueue: string[] = []
const externalOpenSeen = new Set<string>()
// 系统可能为一次多选逐个发出打开通知。
const openBurstQuietMs = 180
let deliveryTimer: ReturnType<typeof setTimeout> | undefined
let externalOpenRendererReady = false

const normalizeExternalPathKey = (p: string): string => {
  try {
    const resolved = path.resolve(p)
    return os.platform() === 'win32' ? resolved.toLowerCase() : resolved
  } catch {
    return os.platform() === 'win32' ? String(p || '').toLowerCase() : String(p || '')
  }
}

const getAudioExtSet = (): Set<string> => {
  try {
    return new Set(
      (store.settingConfig.audioExt || []).map((ext) => String(ext || '').toLowerCase())
    )
  } catch {
    return new Set<string>()
  }
}

export const isSupportedAudioPath = (filePath: string): boolean => {
  return getAudioExtSet().has(path.extname(filePath).toLowerCase())
}

function collectSupportedAudioPaths(paths: string[], directory: string): string[] {
  const accepted: string[] = []
  for (const raw of paths || []) {
    if (typeof raw !== 'string' || !raw.trim() || raw.startsWith('--')) continue
    const normalized = path.resolve(directory, String(raw).replace(/^"+|"+$/g, ''))
    const supported = isSupportedAudioPath(normalized)
    if (!supported) {
      continue
    }
    const key = normalizeExternalPathKey(normalized)
    if (externalOpenSeen.has(key)) continue
    externalOpenSeen.add(key)
    accepted.push(normalized)
  }
  return accepted
}

const getMainWindowWebContents = (): WebContents | null => {
  const target = mainWindow.instance
  if (!target || target.isDestroyed()) return null
  const wc = target.webContents
  if (!wc || wc.isDestroyed()) return null
  return wc
}

export function markExternalOpenRendererNotReady(): void {
  externalOpenRendererReady = false
}

export function hasPendingExternalAudioFiles(): boolean {
  return externalOpenQueue.length > 0
}

export function markExternalOpenRendererReady(sender?: WebContents): void {
  const wc = getMainWindowWebContents()
  if (!wc) {
    externalOpenRendererReady = false
    return
  }
  if (sender && sender.id !== wc.id) return
  externalOpenRendererReady = true
  processExternalOpenQueue()
}

export function queueExternalAudioFiles(paths: string[], directory = process.cwd()): void {
  const accepted = collectSupportedAudioPaths(paths, directory)
  if (accepted.length === 0) return
  externalOpenQueue.push(...accepted)
  clearTimeout(deliveryTimer)
  deliveryTimer = setTimeout(() => {
    deliveryTimer = undefined
    processExternalOpenQueue()
  }, openBurstQuietMs)
}

export function processExternalOpenQueue(): void {
  const wc = getMainWindowWebContents()
  if (deliveryTimer || !wc || !externalOpenRendererReady || !hasPendingExternalAudioFiles()) return
  try {
    wc.send('external-open/imported', { paths: [...externalOpenQueue] })
    externalOpenQueue.length = 0
    externalOpenSeen.clear()
  } catch (error) {
    externalOpenRendererReady = false
    log.error('处理外部音频打开队列失败', error)
  }
}
