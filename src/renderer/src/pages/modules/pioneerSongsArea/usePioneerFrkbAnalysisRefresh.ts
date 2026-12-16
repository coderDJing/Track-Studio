import { computed, onMounted, onUnmounted, type ComputedRef, type ShallowRef } from 'vue'
import { rendererFilePathKey } from '@renderer/utils/filePathComparison'
import type { IPioneerPlaylistTrack } from 'src/types/globals'

type FilePathPayload = { filePath?: unknown } | null | undefined

const ANALYSIS_EVENTS = [
  'song-key-updated',
  'song-grid-updated',
  'song-energy-updated',
  'song-structure-updated',
  'song-waveform-updated'
] as const
const REFRESH_DELAY_MS = 400

/**
 * DJ 曲目没有逐字段的分析事件应用逻辑：FRKB 分析结果落盘后，合并同一批事件，
 * 只重读受影响的行，由主进程在 runtime 读取时重新叠加本机结果。
 */
export function usePioneerFrkbAnalysisRefresh(params: {
  enabled: ComputedRef<boolean>
  originalTracks: ShallowRef<IPioneerPlaylistTrack[]>
  savedFilterActive: ComputedRef<boolean>
  refreshRows: (filePaths: string[]) => Promise<void>
  refreshSavedView: () => void
}) {
  const trackPathKeys = computed(
    () => new Set(params.originalTracks.value.map((track) => rendererFilePathKey(track.filePath)))
  )
  const pending = new Map<string, string>()
  let timer: ReturnType<typeof setTimeout> | null = null

  const flush = () => {
    timer = null
    const filePaths = [...pending.values()]
    pending.clear()
    if (!filePaths.length || !params.enabled.value) return
    if (params.savedFilterActive.value) params.refreshSavedView()
    else void params.refreshRows(filePaths)
  }

  const collect = (value: unknown) => {
    if (!params.enabled.value || typeof value !== 'string' || !value) return
    const key = rendererFilePathKey(value)
    if (!trackPathKeys.value.has(key)) return
    pending.set(key, value)
    if (!timer) timer = setTimeout(flush, REFRESH_DELAY_MS)
  }

  const onFileEvent = (_event: unknown, payload: FilePathPayload) => collect(payload?.filePath)
  const onGridBatch = (_event: unknown, payloads: unknown) => {
    if (!Array.isArray(payloads)) return
    for (const payload of payloads as FilePathPayload[]) collect(payload?.filePath)
  }

  onMounted(() => {
    for (const channel of ANALYSIS_EVENTS) window.electron.ipcRenderer.on(channel, onFileEvent)
    window.electron.ipcRenderer.on('song-grid-batch-updated', onGridBatch)
  })
  onUnmounted(() => {
    for (const channel of ANALYSIS_EVENTS)
      window.electron.ipcRenderer.removeListener(channel, onFileEvent)
    window.electron.ipcRenderer.removeListener('song-grid-batch-updated', onGridBatch)
    if (timer) clearTimeout(timer)
    timer = null
    pending.clear()
  })
}
