import type { RekordboxWaveformStyle } from '../../shared/rekordboxWaveform'
import type { UsbInspectionProgress } from '../../shared/pioneerUsbSync'
import { inspectUsbSync } from '../services/pioneerDeviceLibrary/usbSyncDisk'
import { parentPort } from 'node:worker_threads'

import { readEngineIdentity, readLegacyEngineVersion } from '../services/engineDj/database'
import { readEngineTracks, readEngineTree } from '../services/engineDj/library'

import { engineRuntime, enginePreview } from '../services/engineDj/runtime'
import type { IPioneerPlaylistTrack } from '../../types/globals'
type WorkerRequest =
  | { jobId: number; type: 'engine-runtime'; root: string; tracks: IPioneerPlaylistTrack[] }
  | { jobId: number; type: 'engine-preview'; root: string; paths: string[] }
  | {
      jobId: number
      type:
        | 'read-engine-tree'
        | 'read-engine-identity'
        | 'read-engine-legacy-version'
        | 'inspect-usb-sync'
      root: string
      includeDetails?: boolean
      cancelFlag?: Int32Array
      proof?: import('../services/pioneerDeviceLibrary/usbLocalRecovery').UsbSyncProof
    }
  | {
      jobId: number
      type: 'read-engine-tracks'
      root: string
      playlistId: number
      includeRuntime?: boolean
    }
  | {
      jobId: number
      type: 'read-playlist-tree'
      exportPdbPath: string
    }
  | {
      jobId: number
      type: 'read-playlist-tracks'
      exportPdbPath: string
      playlistId: number
      isHistory?: boolean
    }
  | {
      jobId: number
      type: 'read-preview-waveforms'
      style: RekordboxWaveformStyle
      analyzeFilePaths: string[]
    }
  | {
      jobId: number
      type: 'read-beat-grids'
      analyzeFilePaths: string[]
    }
  | {
      jobId: number
      type: 'read-detail-waveforms'
      style: RekordboxWaveformStyle
      analyzeFilePaths: string[]
    }
  | {
      jobId: number
      type: 'read-cues'
      analyzeFilePaths: string[]
    }
  | {
      jobId: number
      type: 'read-playlist-anlz'
      analyzeFilePaths: string[]
    }

type WorkerResponse = {
  jobId: number
  type: WorkerRequest['type']
  progress?: unknown
  result?: unknown
  error?: string
}

const loadRust = () => {
  return require('rust_package') as {
    readPioneerPlaylistTree?: (exportPdbPath: string) => unknown
    readPioneerPlaylistTracks?: (exportPdbPath: string, playlistId: number) => unknown
    readPioneerHistoryTracks?: (exportPdbPath: string, historyId: number) => unknown
    readPioneerPreviewWaveform?: (analyzeFilePath: string, style: RekordboxWaveformStyle) => unknown
    readPioneerBeatGrid?: (analyzeFilePath: string) => unknown
    readPioneerDetailWaveform?: (analyzeFilePath: string, style: RekordboxWaveformStyle) => unknown
    readPioneerCues?: (analyzeFilePath: string) => unknown
  }
}

const respond = (payload: WorkerResponse) => {
  parentPort?.postMessage(payload)
}

parentPort?.on('message', async (request: WorkerRequest) => {
  try {
    if (request.type === 'inspect-usb-sync') {
      let lastUpdate = 0
      const progress = (update: UsbInspectionProgress) => {
        if (request.cancelFlag && Atomics.load(request.cancelFlag, 0)) throw new Error('核对已取消')
        const now = performance.now()
        if (
          update.stage === 'files' &&
          update.completed > 0 &&
          update.completed < update.total &&
          now - lastUpdate < 100
        )
          return
        lastUpdate = now
        respond({ jobId: request.jobId, type: request.type, progress: update })
      }
      respond({
        jobId: request.jobId,
        type: request.type,
        result: await inspectUsbSync(
          request.root,
          request.proof,
          request.includeDetails === true,
          request.includeDetails ? progress : undefined
        )
      })
      return
    }
    if (request.type === 'engine-runtime' || request.type === 'engine-preview') {
      const result =
        request.type === 'engine-preview'
          ? enginePreview(request.root, request.paths)
          : engineRuntime(request.root, request.tracks)
      respond({ jobId: request.jobId, type: request.type, result })
      return
    }
    if (request.type === 'read-engine-identity' || request.type === 'read-engine-legacy-version') {
      respond({
        jobId: request.jobId,
        type: request.type,
        result:
          request.type === 'read-engine-identity'
            ? readEngineIdentity(request.root)
            : readLegacyEngineVersion(request.root)
      })
      return
    }
    if (request.type === 'read-engine-tree' || request.type === 'read-engine-tracks') {
      const result =
        request.type === 'read-engine-tracks'
          ? readEngineTracks(request.root, request.playlistId, request.includeRuntime)
          : readEngineTree(request.root)
      respond({ jobId: request.jobId, type: request.type, result })
      return
    }
    const rust = loadRust()
    switch (request.type) {
      case 'read-playlist-tree': {
        if (typeof rust.readPioneerPlaylistTree !== 'function') {
          throw new Error('rust_package.readPioneerPlaylistTree 不可用')
        }
        const result = rust.readPioneerPlaylistTree(request.exportPdbPath)
        respond({
          jobId: request.jobId,
          type: request.type,
          result
        })
        return
      }
      case 'read-playlist-tracks': {
        const readTracks = request.isHistory
          ? rust.readPioneerHistoryTracks
          : rust.readPioneerPlaylistTracks
        if (typeof readTracks !== 'function') {
          throw new Error('rust_package Pioneer 曲目读取功能不可用')
        }
        const result = readTracks(request.exportPdbPath, request.playlistId)
        respond({
          jobId: request.jobId,
          type: request.type,
          result
        })
        return
      }
      case 'read-preview-waveforms': {
        if (typeof rust.readPioneerPreviewWaveform !== 'function') {
          throw new Error('rust_package.readPioneerPreviewWaveform 不可用')
        }
        for (const analyzeFilePath of request.analyzeFilePaths) {
          const dump = rust.readPioneerPreviewWaveform(analyzeFilePath, request.style)
          respond({
            jobId: request.jobId,
            type: request.type,
            progress: {
              analyzeFilePath,
              dump
            }
          })
        }
        respond({
          jobId: request.jobId,
          type: request.type,
          result: {
            total: request.analyzeFilePaths.length
          }
        })
        return
      }
      case 'read-beat-grids': {
        if (typeof rust.readPioneerBeatGrid !== 'function') {
          throw new Error('rust_package.readPioneerBeatGrid 不可用')
        }
        for (const analyzeFilePath of request.analyzeFilePaths) {
          const dump = rust.readPioneerBeatGrid(analyzeFilePath)
          respond({
            jobId: request.jobId,
            type: request.type,
            progress: {
              analyzeFilePath,
              dump
            }
          })
        }
        respond({
          jobId: request.jobId,
          type: request.type,
          result: {
            total: request.analyzeFilePaths.length
          }
        })
        return
      }
      case 'read-detail-waveforms': {
        if (typeof rust.readPioneerDetailWaveform !== 'function') {
          throw new Error('rust_package.readPioneerDetailWaveform 不可用')
        }
        for (const analyzeFilePath of request.analyzeFilePaths) {
          const dump = rust.readPioneerDetailWaveform(analyzeFilePath, request.style)
          respond({
            jobId: request.jobId,
            type: request.type,
            progress: {
              analyzeFilePath,
              dump
            }
          })
        }
        respond({
          jobId: request.jobId,
          type: request.type,
          result: {
            total: request.analyzeFilePaths.length
          }
        })
        return
      }
      case 'read-cues': {
        if (typeof rust.readPioneerCues !== 'function') {
          throw new Error('rust_package.readPioneerCues 不可用')
        }
        for (const analyzeFilePath of request.analyzeFilePaths) {
          const dump = rust.readPioneerCues!(analyzeFilePath)
          respond({
            jobId: request.jobId,
            type: request.type,
            progress: {
              analyzeFilePath,
              dump
            }
          })
        }
        respond({
          jobId: request.jobId,
          type: request.type,
          result: {
            total: request.analyzeFilePaths.length
          }
        })
        return
      }
      case 'read-playlist-anlz': {
        if (typeof rust.readPioneerBeatGrid !== 'function') {
          throw new Error('rust_package.readPioneerBeatGrid 不可用')
        }
        if (typeof rust.readPioneerCues !== 'function') {
          throw new Error('rust_package.readPioneerCues 不可用')
        }
        for (const analyzeFilePath of request.analyzeFilePaths) {
          const beatGrid = rust.readPioneerBeatGrid(analyzeFilePath)
          const cues = rust.readPioneerCues(analyzeFilePath)
          respond({
            jobId: request.jobId,
            type: request.type,
            progress: {
              analyzeFilePath,
              beatGrid,
              cues
            }
          })
        }
        respond({
          jobId: request.jobId,
          type: request.type,
          result: {
            total: request.analyzeFilePaths.length
          }
        })
        return
      }
      default:
        throw new Error('unknown pioneer worker request')
    }
  } catch (error) {
    respond({
      jobId: request.jobId,
      type: request.type,
      error: error instanceof Error ? error.message : String(error || 'unknown error')
    })
  }
})
