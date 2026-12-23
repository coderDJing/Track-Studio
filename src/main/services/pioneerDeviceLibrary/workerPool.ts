import type { UsbInspection } from './usbSyncDetection'
import type { RekordboxWaveformStyle } from '../../../shared/rekordboxWaveform'
import { Worker } from 'node:worker_threads'
import { log } from '../../log'
import { resolveMainWorkerPath } from '../../workerPath'

type ReadPlaylistTreeJob = {
  jobId: number
  type: 'read-playlist-tree'
  exportPdbPath: string
}

type ReadPlaylistTracksJob = {
  jobId: number
  type: 'read-playlist-tracks'
  exportPdbPath: string
  playlistId: number
  isHistory?: boolean
}

type ReadPreviewWaveformsJob = {
  jobId: number
  type: 'read-preview-waveforms'
  style: RekordboxWaveformStyle
  analyzeFilePaths: string[]
}

type ReadBeatGridsJob = {
  jobId: number
  type: 'read-beat-grids'
  analyzeFilePaths: string[]
}

type ReadDetailWaveformsJob = {
  jobId: number
  type: 'read-detail-waveforms'
  style: RekordboxWaveformStyle
  analyzeFilePaths: string[]
}

type ReadCueJob = {
  jobId: number
  type: 'read-cues'
  analyzeFilePaths: string[]
}

type ReadPlaylistAnlzJob = {
  jobId: number
  type: 'read-playlist-anlz'
  analyzeFilePaths: string[]
}

type PioneerWorkerJob =
  | {
      jobId: number
      type:
        | 'inspect-usb-sync'
        | 'read-engine-identity'
        | 'read-engine-legacy-version'
        | 'read-engine-tree'
        | 'read-engine-tracks'
        | 'engine-runtime'
        | 'engine-preview'
      root: string
      includeDetails?: boolean
      cancelFlag?: Int32Array
      proof?: import('./usbLocalRecovery').UsbSyncProof
      includeRuntime?: boolean
      playlistId?: number
    }
  | ReadPlaylistTreeJob
  | ReadPlaylistTracksJob
  | ReadPreviewWaveformsJob
  | ReadBeatGridsJob
  | ReadDetailWaveformsJob
  | ReadCueJob
  | ReadPlaylistAnlzJob

type PioneerWorkerResponse = {
  jobId: number
  type: PioneerWorkerJob['type']
  progress?: unknown
  result?: unknown
  error?: string
}

class PioneerDeviceWorkerPool {
  private worker: Worker | null = null
  private nextJobId = 0
  private pending = new Map<
    number,
    {
      resolve: (value: unknown) => void
      reject: (error: Error) => void
      type: PioneerWorkerJob['type']
      onProgress?: (progress: unknown) => void
    }
  >()

  private ensureWorker() {
    if (this.worker) return this.worker
    const workerPath = resolveMainWorkerPath(__dirname, 'pioneerDeviceLibraryWorker.js')
    const worker = new Worker(workerPath)

    worker.on('message', (payload: PioneerWorkerResponse) => {
      const job = this.pending.get(payload.jobId)
      if (!job) return
      if (typeof payload.progress !== 'undefined') {
        job.onProgress?.(payload.progress)
        return
      }
      this.pending.delete(payload.jobId)
      if (payload.error) {
        job.reject(new Error(payload.error))
        return
      }
      job.resolve(payload.result)
    })

    worker.on('error', (error: Error) => {
      log.error('[pioneer-device-library] worker error', error)
      this.failAllPending(error)
      this.worker = null
    })

    worker.on('exit', (code) => {
      if (this.worker !== worker) return
      if (code !== 0 || this.pending.size) {
        const error = new Error(`pioneer device worker exited with code ${code}`)
        log.error('[pioneer-device-library] worker exit', error)
        this.failAllPending(error)
      }
      this.worker = null
    })

    this.worker = worker
    return worker
  }

  private failAllPending(error: Error) {
    for (const [, job] of this.pending) {
      job.reject(error)
    }
    this.pending.clear()
  }

  private runJob<T>(
    type: PioneerWorkerJob['type'],
    payload: Omit<PioneerWorkerJob, 'jobId' | 'type'>,
    options?: { onProgress?: (progress: unknown) => void }
  ): Promise<T> {
    const worker = this.ensureWorker()
    const jobId = ++this.nextJobId
    const message = {
      jobId,
      type,
      ...payload
    } as PioneerWorkerJob

    return new Promise<T>((resolve, reject) => {
      this.pending.set(jobId, {
        resolve: resolve as (value: unknown) => void,
        reject,
        type,
        onProgress: options?.onProgress
      })
      worker.postMessage(message)
    })
  }

  engineRuntime(root: string, tracks: import('../../../types/globals').IPioneerPlaylistTrack[]) {
    return this.runJob<typeof tracks>('engine-runtime', { root, tracks })
  }
  enginePreview(root: string, paths: string[]) {
    return this.runJob<ReturnType<typeof import('../engineDj/runtime').enginePreview>>(
      'engine-preview',
      { root, paths }
    )
  }
  inspectUsbSync(
    root: string,
    proof?: import('./usbLocalRecovery').UsbSyncProof,
    includeDetails = false,
    inspection?: UsbInspection
  ) {
    return this.runJob<
      import('../../../shared/pioneerUsbSync').UsbSyncReport & { verifiedBase?: string }
    >(
      'inspect-usb-sync',
      {
        root,
        proof,
        includeDetails,
        cancelFlag: inspection?.cancelFlag
      },
      inspection
    )
  }
  readEngineIdentity(root: string) {
    return this.runJob<string>('read-engine-identity', { root })
  }

  readLegacyEngineVersion(root: string) {
    return this.runJob<string | undefined>('read-engine-legacy-version', { root })
  }

  readEngineTree(root: string) {
    return this.runJob<ReturnType<typeof import('../engineDj/library').readEngineTree>>(
      'read-engine-tree',
      { root }
    )
  }

  readEngineTracks(root: string, playlistId: number, includeRuntime = true) {
    return this.runJob<ReturnType<typeof import('../engineDj/library').readEngineTracks>>(
      'read-engine-tracks',
      { root, playlistId, includeRuntime }
    )
  }

  readPlaylistTree<T>(exportPdbPath: string) {
    return this.runJob<T>('read-playlist-tree', { exportPdbPath })
  }

  readPlaylistTracks<T>(exportPdbPath: string, playlistId: number, isHistory?: boolean) {
    return this.runJob<T>('read-playlist-tracks', { exportPdbPath, playlistId, isHistory })
  }

  readPreviewWaveforms<T>(
    analyzeFilePaths: string[],
    onProgress: (progress: unknown) => void,
    style: RekordboxWaveformStyle
  ) {
    return this.runJob<T>('read-preview-waveforms', { analyzeFilePaths, style }, { onProgress })
  }

  readBeatGrids<T>(analyzeFilePaths: string[], onProgress?: (progress: unknown) => void) {
    return this.runJob<T>('read-beat-grids', { analyzeFilePaths }, { onProgress })
  }

  readDetailWaveforms<T>(
    analyzeFilePaths: string[],
    onProgress: (progress: unknown) => void,
    style: RekordboxWaveformStyle
  ) {
    return this.runJob<T>('read-detail-waveforms', { analyzeFilePaths, style }, { onProgress })
  }

  readCues<T>(analyzeFilePaths: string[], onProgress?: (progress: unknown) => void) {
    return this.runJob<T>('read-cues', { analyzeFilePaths }, { onProgress })
  }

  readPlaylistAnlz<T>(analyzeFilePaths: string[], onProgress?: (progress: unknown) => void) {
    return this.runJob<T>('read-playlist-anlz', { analyzeFilePaths }, { onProgress })
  }
}

let pioneerDeviceWorkerPool: PioneerDeviceWorkerPool | null = null

export const getPioneerDeviceWorkerPool = () => {
  if (pioneerDeviceWorkerPool) return pioneerDeviceWorkerPool
  pioneerDeviceWorkerPool = new PioneerDeviceWorkerPool()
  return pioneerDeviceWorkerPool
}

export const readPioneerPlaylistTreeInWorker = <T>(exportPdbPath: string) =>
  getPioneerDeviceWorkerPool().readPlaylistTree<T>(exportPdbPath)

export const readPioneerPlaylistTracksInWorker = <T>(
  exportPdbPath: string,
  playlistId: number,
  isHistory?: boolean
) => getPioneerDeviceWorkerPool().readPlaylistTracks<T>(exportPdbPath, playlistId, isHistory)

export const readPioneerPreviewWaveformsInWorker = <T>(
  analyzeFilePaths: string[],
  onProgress: (progress: unknown) => void,
  style: RekordboxWaveformStyle
) => getPioneerDeviceWorkerPool().readPreviewWaveforms<T>(analyzeFilePaths, onProgress, style)

export const readPioneerBeatGridsInWorker = <T>(
  analyzeFilePaths: string[],
  onProgress?: (progress: unknown) => void
) => getPioneerDeviceWorkerPool().readBeatGrids<T>(analyzeFilePaths, onProgress)

export const readPioneerDetailWaveformsInWorker = <T>(
  analyzeFilePaths: string[],
  onProgress: (progress: unknown) => void,
  style: RekordboxWaveformStyle
) => getPioneerDeviceWorkerPool().readDetailWaveforms<T>(analyzeFilePaths, onProgress, style)

export const readPioneerCuesInWorker = <T>(
  analyzeFilePaths: string[],
  onProgress?: (progress: unknown) => void
) => getPioneerDeviceWorkerPool().readCues<T>(analyzeFilePaths, onProgress)

export const readPioneerPlaylistAnlzInWorker = <T>(
  analyzeFilePaths: string[],
  onProgress?: (progress: unknown) => void
) => getPioneerDeviceWorkerPool().readPlaylistAnlz<T>(analyzeFilePaths, onProgress)
