import { parentPort } from 'node:worker_threads'
import { analyzeUsbImportSong } from '../services/pioneerDeviceLibrary/importAssets/analysis'
import type { ImportAssetJob } from '../services/pioneerDeviceLibrary/importAssets/types'
import {
  measuredFingerprint,
  repairWaveInput,
  type WaveCheckJob
} from '../services/pioneerDeviceLibrary/usbMediaRepairWave'

parentPort?.on('message', async (job: ImportAssetJob | WaveCheckJob | null) => {
  if (!job) process.exit(0)
  try {
    if ('kind' in job) {
      const dsp = require('rust_package') as typeof import('rust_package')
      const audio = dsp.decodeStructureAudio(job.source)
      const { samples, songPoints } = await repairWaveInput(job, audio.samples, audio.rate)
      const fingerprint = measuredFingerprint(
        dsp.computeUsbWaveforms(samples, audio.rate),
        songPoints
      )
      parentPort?.postMessage({ fingerprint })
    } else parentPort?.postMessage(await analyzeUsbImportSong(job))
  } catch (error) {
    parentPort?.postMessage({ error: error instanceof Error ? error.message : String(error) })
  }
})
