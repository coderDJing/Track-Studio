import { lstat } from 'node:fs/promises'
import type { UsbCleanupItem } from '../../../shared/pioneerUsbCleanup'
import type { WaveformListPreviewData } from '../../../shared/waveformSurfaceCache'
import type { IPioneerPreviewWaveformData } from '../../../types/globals'
import { decodeAudioShared } from '../audioDecodePool'
import { renderPersistedWaveform } from '../persistedWaveform'
import { assertUsbFileContainment, resolveUsbFile, usbAnalysisFamily } from './usbWriteFiles'
import { loadPioneerPreviewWaveformsByDrivePath } from './waveform'
import { resolveDeviceWaveformStyle } from './waveformStyle'

/** The handler supplies a scan-owned item under the device read lock. Never enqueue analysis or persist a preview. */
export async function readCleanupWaveform(
  root: string,
  item: UsbCleanupItem
): Promise<IPioneerPreviewWaveformData | WaveformListPreviewData> {
  if (item.kind !== 'unassigned' && item.kind !== 'orphan') throw Error('Not an audio item')
  const file = resolveUsbFile(root, item.path)
  await assertUsbFileContainment(root, file)
  const stat = await lstat(file)
  if (!stat.isFile() || stat.size !== item.bytes) throw Error('Audio has changed')
  if (item.analyzePath && !item.issue) {
    const analysis = resolveUsbFile(root, item.analyzePath)
    for (const sibling of usbAnalysisFamily(analysis)) await assertUsbFileContainment(root, sibling)
    const previews = await loadPioneerPreviewWaveformsByDrivePath(
      root,
      [item.analyzePath],
      await resolveDeviceWaveformStyle(root, 'usb')
    )
    const native = previews.items[0]?.data
    if (native) return native
  }
  const decoded = await decodeAudioShared(file, {
    fileStat: { size: stat.size, mtimeMs: stat.mtimeMs },
    analyzeKey: false,
    needWaveform: true,
    priority: 'low',
    traceLabel: 'usb-cleanup-preview'
  })
  const preview = await renderPersistedWaveform(decoded.mixxxWaveformData, 'listPreview')
  if (!preview) throw Error('Waveform unavailable')
  return preview
}
