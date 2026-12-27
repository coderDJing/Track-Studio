import { shallowRef } from 'vue'
import type {
  UsbCleanupItem,
  UsbCleanupRequest,
  UsbCleanupResponse
} from '@shared/pioneerUsbCleanup'
import type { WaveformListPreviewData } from '@shared/waveformSurfaceCache'
import type { IPioneerPreviewWaveformData } from 'src/types/globals'
import type { PioneerDriveIcon } from '../useRekordboxSourceIcons'

export type CleanupDrive = Pick<PioneerDriveIcon, 'path' | 'usbUuid' | 'libraryType'>
export type CleanupWaveform = WaveformListPreviewData | IPioneerPreviewWaveformData
type Subscriber = (data: CleanupWaveform | null) => void
type WaveJob = {
  request: UsbCleanupRequest & { id: string }
  subscribers: Set<Subscriber>
}

export function cleanupSource(drive: CleanupDrive, runId: string): UsbCleanupRequest {
  return { rootPath: drive.path, usbUuid: drive.usbUuid ?? '', runId }
}

export function cleanupAudioPath(
  drive: Pick<CleanupDrive, 'path'>,
  track: Pick<UsbCleanupItem, 'path'>
) {
  const separator = drive.path.includes('\\') ? '\\' : '/'
  return drive.path.replace(/[\\/]+$/, '') + separator + track.path.replaceAll('/', separator)
}

// Only one reader per USB dialog, even when rapidly scrolling a virtual list.
// Queued work without a visible consumer is discarded before dispatch.
const cache = new Map<string, CleanupWaveform>()
const jobs = new Map<string, WaveJob>()
let reading = false
const drain = async () => {
  if (reading) return
  reading = true
  try {
    for (const [key, job] of jobs) {
      let waveform: CleanupWaveform | null = null
      try {
        const response: UsbCleanupResponse<CleanupWaveform> =
          await window.electron.ipcRenderer.invoke(
            'pioneer-device-library:cleanup-waveform',
            job.request
          )
        if (response.ok) waveform = response.result
      } catch {
        // A failed preview still allows the user to play or seek the actual file.
      }
      jobs.delete(key)
      if (waveform && job.subscribers.size) {
        cache.set(key, waveform)
        if (cache.size > 96) cache.delete(cache.keys().next().value!)
      }
      for (const notify of job.subscribers) notify(waveform)
    }
  } finally {
    reading = false
  }
}

export function subscribeCleanupWaveform(
  request: UsbCleanupRequest & { id: string },
  notify: Subscriber,
  priority = false
) {
  const key = JSON.stringify([request.runId, request.usbUuid, request.rootPath, request.id])
  const cached = cache.get(key)
  if (cached) {
    cache.delete(key)
    cache.set(key, cached)
    notify(cached)
    return () => {}
  }
  const job = jobs.get(key) ?? { request, subscribers: new Set<Subscriber>() }
  job.subscribers.add(notify)
  jobs.set(key, job)
  if (priority && jobs.size > 1) {
    // The first job may already be running. Keep it in place and put the active track second.
    for (const [otherKey, other] of Array.from(jobs).slice(1)) {
      if (other === job) continue
      jobs.delete(otherKey)
      jobs.set(otherKey, other)
    }
  }
  void drain()
  return () => {
    job.subscribers.delete(notify)
    if (!job.subscribers.size && jobs.keys().next().value !== key) jobs.delete(key)
  }
}

export const cleanupPlayhead = shallowRef<{ runId: string; id: string; percent: number } | null>(
  null
)
