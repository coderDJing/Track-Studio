import { parentPort } from 'node:worker_threads'
import { describeBeatThisDevice, resolveBeatThisRuntime } from './beatThisRuntime'
import type { AnalysisDevicePreview } from '../../shared/analysisDevice'

// The probe launches Python synchronously. Keep it off Electron's main thread.
const probe = (): AnalysisDevicePreview => {
  try {
    const runtime = resolveBeatThisRuntime(true)
    return runtime
      ? { status: 'ready', device: describeBeatThisDevice(runtime) }
      : { status: 'missing' }
  } catch {
    return { status: 'error' }
  }
}
parentPort?.postMessage(probe())
