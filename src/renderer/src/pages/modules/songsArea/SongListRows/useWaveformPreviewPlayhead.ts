import { computed, onScopeDispose, ref, watch, type Ref } from 'vue'
import { isQqOnlineTrackPath, qqOnlineTrackPath } from '@shared/qqMusic'
import type { ISongInfo } from 'src/types/globals'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import emitter from '@renderer/utils/mitt'

type PreviewSource = { sourcePane?: string; sourceSongListUUID?: string }

export function useWaveformPreviewPlayhead(
  visibleRows: Ref<{ song: ISongInfo }[]>,
  redraw: (path: string) => void,
  source: { sourcePaneKey: Ref<string>; sourceSongListUUID: Ref<string> }
) {
  const ownsPreview = (payload: PreviewSource) =>
    (payload.sourcePane || '') === source.sourcePaneKey.value &&
    (payload.sourceSongListUUID || '') === source.sourceSongListUUID.value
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
  function onState(
    payload: PreviewSource & { active?: boolean; filePath?: string; song?: ISongInfo | null }
  ) {
    // 切换预览只发新来源的 active，旧窗格即使文件路径相同也要撤掉播放指针。
    if (payload.active) {
      if (payload.filePath && ownsPreview(payload)) setSource(payload.filePath, payload.song)
      else setSource('')
    } else if (
      ownsPreview(payload) &&
      (!payload.filePath || sameRendererFilePath(sourcePath.value, payload.filePath))
    ) {
      setSource('')
    }
    if (displayPath.value !== paintedPath) drawProgress()
  }
  function onProgress(payload: PreviewSource & { filePath?: string; percent?: number }) {
    if (!payload.filePath || !ownsPreview(payload)) return
    setSource(payload.filePath)
    const percent = payload.percent ?? 0
    previewPercent.value = Number.isFinite(percent) ? Math.min(1, Math.max(0, percent)) : 0
    drawProgress()
  }
  watch([source.sourcePaneKey, source.sourceSongListUUID], () => setSource(''), { flush: 'sync' })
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
