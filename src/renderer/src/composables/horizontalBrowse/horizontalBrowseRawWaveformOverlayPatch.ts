import { normalizeSongHotCues } from '@shared/hotCues'
import { normalizeSongMemoryCues } from '@shared/memoryCues'
import type { HorizontalBrowseDetailLiveCanvasOverlayPatch } from '@renderer/workers/horizontalBrowseDetailLiveCanvas.types'
import {
  resolveHorizontalBrowseAudioEditAccentColor,
  resolveHorizontalBrowseCueAccentColor
} from './horizontalBrowseRawWaveformCanvasData'
import type { UseHorizontalBrowseRawWaveformCanvasOptions } from './horizontalBrowseRawWaveformCanvasTypes'
import { resolveHorizontalBrowseWorkerLoopRange } from './horizontalBrowseRawWaveformRenderPayload'

export const buildHorizontalBrowseMarkerOverlayPatch = (
  options: UseHorizontalBrowseRawWaveformCanvasOptions
): HorizontalBrowseDetailLiveCanvasOverlayPatch => ({
  cueSeconds: Number.isFinite(Number(options.cueSeconds())) ? Number(options.cueSeconds()) : null,
  hotCues: normalizeSongHotCues(options.hotCues()),
  memoryCues: normalizeSongMemoryCues(options.memoryCues()),
  loopRange: resolveHorizontalBrowseWorkerLoopRange(options.loopRange()),
  audioEditSelection: resolveHorizontalBrowseWorkerLoopRange(options.audioEditSelection?.()),
  audioEditPendingStartSec:
    options.audioEditPendingStartSec?.() == null
      ? null
      : Number(options.audioEditPendingStartSec()) || 0,
  audioEditPendingEndSec:
    options.audioEditPendingEndSec?.() == null
      ? null
      : Number(options.audioEditPendingEndSec()) || 0,
  audioEditAccentColor: resolveHorizontalBrowseAudioEditAccentColor(),
  cueAccentColor: resolveHorizontalBrowseCueAccentColor()
})

export const createHorizontalBrowseRawWaveformOverlayPatcher = (params: {
  options: UseHorizontalBrowseRawWaveformCanvasOptions
  canPatchInPlace: () => boolean
  postOverlayPatch: (patch: HorizontalBrowseDetailLiveCanvasOverlayPatch) => void
  scheduleFullDraw: () => void
}) => {
  let microtaskQueued = false
  let disposed = false

  const flush = () => {
    microtaskQueued = false
    if (disposed) return
    if (!params.canPatchInPlace()) {
      params.scheduleFullDraw()
      return
    }
    params.postOverlayPatch(buildHorizontalBrowseMarkerOverlayPatch(params.options))
  }

  const scheduleMarkerOverlayDraw = () => {
    if (disposed || microtaskQueued) return
    microtaskQueued = true
    queueMicrotask(flush)
  }

  const dispose = () => {
    disposed = true
    microtaskQueued = false
  }

  return {
    scheduleMarkerOverlayDraw,
    dispose
  }
}
