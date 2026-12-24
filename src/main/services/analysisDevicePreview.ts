import { Worker } from 'node:worker_threads'
import type { AnalysisDevice, AnalysisDevicePreview } from '../../shared/analysisDevice'
import { resolveMainWorkerPath } from '../workerPath'

let pending: Promise<AnalysisDevicePreview> | undefined

async function probeDevice(): Promise<AnalysisDevicePreview> {
  const result = await new Promise<AnalysisDevicePreview>((resolve) => {
    const worker = new Worker(resolveMainWorkerPath(__dirname, 'beatThisDeviceWorker.js'))
    worker.once('message', resolve)
    worker.once('error', () => resolve({ status: 'error' }))
    worker.once('exit', () => resolve({ status: 'error' }))
  })
  if (result.status !== 'ready') return result
  return { status: 'ready', device: await withDetectedAdapter(result.device) }
}

let adapterProbe: Promise<string | undefined> | undefined
async function detectAdapter() {
  const { probeWindowsGpuAdapters } = await import('./mixtapeStemSeparationProbe')
  const { names } = await probeWindowsGpuAdapters()
  return names.find((n) => /nvidia/i.test(n)) ?? names.find((n) => /radeon|arc\b/i.test(n))
}

// A batch can start before the dialog finishes probing. Enrich its CPU report
// independently without delaying the first progress update or the analysis.
export async function withDetectedAdapter(device: AnalysisDevice): Promise<AnalysisDevice> {
  if (device.backend !== 'cpu' || process.platform !== 'win32') return device
  adapterProbe ??= detectAdapter()
    .catch(() => undefined)
    .finally(() => {
      adapterProbe = undefined
    })
  const name = await adapterProbe
  if (!name) return device
  const missingCuda = /nvidia/i.test(name) && device.reason === 'noAccelerator'
  return { ...device, name, reason: missingCuda ? 'cudaMissing' : device.reason }
}

export const getAnalysisDevicePreview = () => {
  pending ??= probeDevice().finally(() => {
    pending = undefined
  })
  return pending
}
