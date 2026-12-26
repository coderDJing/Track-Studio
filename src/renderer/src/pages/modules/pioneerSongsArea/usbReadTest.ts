import { shallowRef } from 'vue'
import type { UsbOrderSource } from '@shared/usbOrder'

export type UsbReadReport = {
  source: UsbOrderSource
  running: boolean
  seconds: number
  count: number
  slow: number
  failures: number
  recovered: number
  worst: number
}

// Keep the report outside the pane. A disconnect removes the pane while the
// same-volume probe must still be able to observe a subsequent reconnect.
export const usbReadReport = shallowRef<UsbReadReport>()
let stopCurrent: (() => void) | undefined
export const stopUsbReadTest = () => stopCurrent?.()

export function startUsbReadTest(source: UsbOrderSource, files: string[]) {
  const paths = [...new Set(files.filter(Boolean))]
  if (!paths.length || stopCurrent) return
  const started = performance.now()
  let interrupted = false,
    reading = false
  const report: UsbReadReport = {
    source,
    running: true,
    seconds: 0,
    count: 0,
    slow: 0,
    failures: 0,
    recovered: 0,
    worst: 0
  }
  const publish = () => {
    usbReadReport.value = { ...report }
  }
  const stop = () => {
    clearInterval(timer)
    report.running = false
    stopCurrent = undefined
    publish()
  }
  const tick = async () => {
    report.seconds = Math.min(120, Math.floor((performance.now() - started) / 1000))
    if (report.seconds >= 120) {
      stop()
      return
    }
    publish()
    if (reading) return
    reading = true
    const sample = report.count + report.failures
    try {
      const { ms } = await window.electron.ipcRenderer.invoke(
        'pioneer-device-library:health-probe',
        source,
        paths[sample % paths.length],
        sample
      )
      if (interrupted) report.recovered++
      interrupted = false
      report.count++
      report.worst = Math.max(report.worst, ms)
      if (ms >= 500) report.slow++
    } catch {
      interrupted = true
      report.failures++
    } finally {
      reading = false
      if (report.running) publish()
    }
  }
  const timer = setInterval(tick, 1000)
  stopCurrent = stop
  void tick()
}
