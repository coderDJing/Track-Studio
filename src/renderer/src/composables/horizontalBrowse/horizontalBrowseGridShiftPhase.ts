import { ref, watch } from 'vue'
import type { HorizontalBrowseTransportBeatGridInput } from '@shared/horizontalBrowseTransport'
import type { SongBeatGridClipV2, SongBeatGridMapV2 } from '@shared/songBeatGridMapV2'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'

// 整体平移时只改变各段锚点。使用未折回到第一拍的锚点，避免越过零点时多算一拍。
export const resolveWholeGridShiftSec = (
  from: readonly SongBeatGridClipV2[],
  to: readonly SongBeatGridClipV2[]
) => {
  if (!from.length || from.length !== to.length) return null
  const shift = to[0].anchorSec - from[0].anchorSec
  const translated = from.every((clip, index) => {
    const next = to[index]
    return (
      next.startSec === clip.startSec &&
      next.bpm === clip.bpm &&
      next.downbeatBeatOffset === clip.downbeatBeatOffset &&
      Math.abs(next.anchorSec - clip.anchorSec - shift) < 0.000001
    )
  })
  return translated ? shift : null
}

export const useHorizontalBrowseGridShiftPhase = (params: {
  filePath: () => string | undefined
  linked: () => boolean
  previewGrid: () => SongBeatGridMapV2 | null
  alignPausedPreview: () => void
}) => {
  const offsetSec = ref(0)
  let pending = false
  const clear = () => {
    pending = false
    offsetSec.value = 0
  }
  watch(params.linked, (active) => {
    if (!active) clear()
  })

  const apply = (deltaMs: number) => {
    if (!Number.isFinite(deltaMs) || !deltaMs) return
    pending = true
    offsetSec.value += deltaMs / 1000
    params.alignPausedPreview()
  }

  const confirm = (grid: HorizontalBrowseTransportBeatGridInput) => {
    if (!pending || !grid.filePath || !sameRendererFilePath(params.filePath(), grid.filePath))
      return
    // 原生快照已经包含这次校相。连点时，预览可能比这次写入又多走了几步。
    const preview = params.previewGrid()
    const firstEntry = grid.rekordboxBeatGridEntries?.[0]
    if (!grid.beatGridClips && !firstEntry) return
    let remaining: number | null = null
    if (preview && grid.beatGridClips) {
      remaining = resolveWholeGridShiftSec(grid.beatGridClips, preview.clips)
    } else if (preview && firstEntry) {
      remaining = preview.clips[0].anchorSec - firstEntry.timeMs / 1000
    }
    if (remaining === null || Math.abs(remaining) < 0.000001) clear()
    else offsetSec.value = remaining
  }

  return { offsetSec, apply, clear, confirm }
}
