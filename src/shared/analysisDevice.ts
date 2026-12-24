export type AnalysisCpuReason =
  'forced' | 'incompatible' | 'cudaUnavailable' | 'probeFailed' | 'cudaMissing' | 'noAccelerator'

/** Only device information crosses IPC. Keep Python paths and probe output local. */
export type AnalysisDevice = {
  backend: string
  name?: string
  reason?: AnalysisCpuReason
}

export type AnalysisDevicePreview =
  { status: 'ready'; device: AnalysisDevice } | { status: 'missing' | 'error' }
