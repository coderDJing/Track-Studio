import type { createHorizontalBrowseDetailLiveCanvasBufferManager } from './horizontalBrowseDetailLiveCanvasBuffers'
import type { PlaybackAnimationState } from './horizontalBrowseDetailLiveCanvasRenderState'
import type {
  HorizontalBrowseDetailLiveCanvasOverlayPatch,
  HorizontalBrowseDetailLiveCanvasRenderRequest
} from './horizontalBrowseDetailLiveCanvas.types'

type CommittedBufferOverlay = {
  request: HorizontalBrowseDetailLiveCanvasRenderRequest
  rangeStartSec: number
  rangeDurationSec: number
}

export const applyHorizontalBrowseOverlayPatchToRequest = (
  request: HorizontalBrowseDetailLiveCanvasRenderRequest,
  patch: HorizontalBrowseDetailLiveCanvasOverlayPatch
): HorizontalBrowseDetailLiveCanvasRenderRequest => ({
  ...request,
  cueSeconds: patch.cueSeconds,
  hotCues: patch.hotCues,
  memoryCues: patch.memoryCues,
  loopRange: patch.loopRange,
  audioEditSelection: patch.audioEditSelection,
  audioEditPendingStartSec: patch.audioEditPendingStartSec,
  audioEditPendingEndSec: patch.audioEditPendingEndSec,
  audioEditAccentColor: patch.audioEditAccentColor,
  cueAccentColor: patch.cueAccentColor
})

export const createHorizontalBrowseDetailLiveCanvasCommittedOverlays = () => {
  const committedByBuffer = new Map<number, CommittedBufferOverlay>()

  const record = (
    bufferIndex: number | undefined,
    request: HorizontalBrowseDetailLiveCanvasRenderRequest,
    rangeStartSec: number,
    rangeDurationSec: number
  ) => {
    committedByBuffer.set(bufferIndex === 1 ? 1 : 0, {
      request,
      rangeStartSec,
      rangeDurationSec
    })
  }

  const clear = () => {
    committedByBuffer.clear()
  }

  const handleWorkerOverlayUpdate = (params: {
    patch: HorizontalBrowseDetailLiveCanvasOverlayPatch
    bufferManager: ReturnType<typeof createHorizontalBrowseDetailLiveCanvasBufferManager>
    getPendingRender: () => HorizontalBrowseDetailLiveCanvasRenderRequest | null
    setPendingRender: (next: HorizontalBrowseDetailLiveCanvasRenderRequest) => void
    playbackAnimation: PlaybackAnimationState | null
    deferredTileWork: { request: HorizontalBrowseDetailLiveCanvasRenderRequest } | null
  }) => {
    const pending = params.getPendingRender()
    if (pending) {
      params.setPendingRender(applyHorizontalBrowseOverlayPatchToRequest(pending, params.patch))
    }
    if (params.playbackAnimation) {
      params.playbackAnimation.request = applyHorizontalBrowseOverlayPatchToRequest(
        params.playbackAnimation.request,
        params.patch
      )
    }
    if (params.deferredTileWork) {
      params.deferredTileWork.request = applyHorizontalBrowseOverlayPatchToRequest(
        params.deferredTileWork.request,
        params.patch
      )
    }
    let rendered = false
    for (const [bufferIndex, entry] of committedByBuffer.entries()) {
      const nextRequest = applyHorizontalBrowseOverlayPatchToRequest(entry.request, params.patch)
      entry.request = nextRequest
      const target = params.bufferManager.resolve(bufferIndex)
      if (!target) continue
      target.overlayRenderer.render(nextRequest, entry.rangeStartSec, entry.rangeDurationSec, null)
      rendered = true
    }
    return rendered
  }

  return {
    record,
    clear,
    handleWorkerOverlayUpdate
  }
}
