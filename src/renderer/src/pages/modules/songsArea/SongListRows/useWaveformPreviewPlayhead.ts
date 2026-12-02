import { computed, onScopeDispose, ref, watch, type Ref } from 'vue'
import { isQqOnlineTrackPath, qqOnlineTrackPath } from '@shared/qqMusic'
import type { ISongInfo } from 'src/types/globals'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import emitter from '@renderer/utils/mitt'

export function useWaveformPreviewPlayhead(
  visibleRows: Ref<{ song: ISongInfo }[]>,
  redraw: (path: string) => void
) {
  const sourcePath = ref('')
  const qqPath = ref('')
  const previewPercent = ref(0)
  const displayPath = computed(() => {
    if (!sourcePath.value || !qqPath.value) return sourcePath.value
    const row = visibleRows.value.find(({ song }) => {
      const origin = song.qqMusicOrigin
      return origin && qqOnlineTrackPath(origin.id, origin.mid) === qqPath.value
    })
    return row?.song.filePath || sourcePath.value
  })
  let paintedPath = ''
  function drawProgress() {
    const current = displayPath.value
    if (paintedPath && paintedPath !== current) redraw(paintedPath)
    if (current) redraw(current)
    paintedPath = current
  }

  function setSource(filePath: string, song?: ISongInfo | null) {
    const changed = !sameRendererFilePath(sourcePath.value, filePath)
    const origin = song?.qqMusicOrigin
    if (origin) qqPath.value = qqOnlineTrackPath(origin.id, origin.mid)
    else if (changed) qqPath.value = isQqOnlineTrackPath(filePath) ? filePath : ''
    if (changed) previewPercent.value = 0
    sourcePath.value = filePath
  }
  function beginPreview(song: ISongInfo, percent: number) {
    setSource(song.filePath, song)
    previewPercent.value = percent
    drawProgress()
  }
  function onState(payload: { active?: boolean; filePath?: string; song?: ISongInfo | null }) {
    if (payload.active && payload.filePath) setSource(payload.filePath, payload.song)
    else if (!payload.filePath || sameRendererFilePath(sourcePath.value, payload.filePath)) {
      setSource('')
    }
    if (displayPath.value !== paintedPath) drawProgress()
  }
  function onProgress(payload: { filePath?: string; percent?: number }) {
    if (!payload.filePath) return
    setSource(payload.filePath)
    const percent = payload.percent ?? 0
    previewPercent.value = Number.isFinite(percent) ? Math.min(1, Math.max(0, percent)) : 0
    drawProgress()
  }
  watch(
    displayPath,
    (current) => {
      if (current !== paintedPath) drawProgress()
    },
    { flush: 'post' }
  )
  emitter.on('waveform-preview:state', onState)
  emitter.on('waveform-preview:progress', onProgress)
  onScopeDispose(() => {
    emitter.off('waveform-preview:state', onState)
    emitter.off('waveform-preview:progress', onProgress)
  })
  const isWaveformPreviewActive = (filePath: string) =>
    !!displayPath.value && sameRendererFilePath(displayPath.value, filePath)
  const getWaveformPreviewPlayheadStyle = (filePath: string) =>
    isWaveformPreviewActive(filePath) ? { left: `${previewPercent.value * 100}%` } : {}
  return { previewPercent, beginPreview, isWaveformPreviewActive, getWaveformPreviewPlayheadStyle }
}
