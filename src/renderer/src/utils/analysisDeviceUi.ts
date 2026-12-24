import type { AnalysisDevice, AnalysisDevicePreview } from '@shared/analysisDevice'
import { t } from './translate'

const labels: Record<string, string> = {
  cuda: 'CUDA',
  directml: 'DirectML',
  xpu: 'XPU',
  mps: 'Metal',
  cpu: 'CPU'
}

export const deviceLabel = (device: AnalysisDevice) => labels[device.backend] ?? device.backend
export const deviceDetail = (device: AnalysisDevice) => {
  const label = deviceLabel(device)
  if (device.backend !== 'cpu') return [label, device.name].filter(Boolean).join(' · ')
  const reason = t(`tracks.deviceReason.${device.reason ?? 'noAccelerator'}`)
  const detected = device.name ? t('tracks.deviceDetected', { name: device.name }) : ''
  return [label, detected, reason].filter(Boolean).join(' · ')
}

export const previewAnalysisDevice = async (): Promise<AnalysisDevicePreview> => {
  try {
    return await window.electron.ipcRenderer.invoke('analysis-runtime:preview-device')
  } catch {
    return { status: 'error' }
  }
}
