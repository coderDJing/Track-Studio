import type { MiniPlayerHostState, MiniPlayerPlayhead } from '@shared/miniPlayerWindow'
import { clampVolumeValue } from '@renderer/utils/windowVolume'
import { cloneMiniPlayerHostState } from './miniPlayerStateClone'

const isSequenced = (state?: MiniPlayerPlayhead | null) =>
  !!state?.streamId && Number.isSafeInteger(state.sequence) && state.sequence > 0

export function createMiniPlayerPlaybackState() {
  const retiredStreams = new Set<string>()

  function receiveHostState(current: MiniPlayerHostState | null, payload: MiniPlayerHostState) {
    if (!isSequenced(payload) || retiredStreams.has(payload.streamId)) return null
    if (current?.streamId === payload.streamId && payload.sequence <= current.sequence) return null
    if (current && current.streamId !== payload.streamId) retiredStreams.add(current.streamId)
    return cloneMiniPlayerHostState(payload)
  }

  function receivePlayhead(current: MiniPlayerHostState | null, payload: MiniPlayerPlayhead) {
    if (
      !current ||
      !isSequenced(payload) ||
      current.streamId !== payload.streamId ||
      current.playbackTarget !== payload.playbackTarget ||
      payload.sequence <= current.sequence
    )
      return null
    return {
      ...current,
      sequence: payload.sequence,
      publishedAtMs: payload.publishedAtMs,
      currentSeconds: Number(payload.currentSeconds) || 0,
      durationSeconds: Number(payload.durationSeconds) || 0,
      isPlaying: !!payload.isPlaying,
      volume: clampVolumeValue(payload.volume),
      volumeCommandId: payload.volumeCommandId
    }
  }

  return { receiveHostState, receivePlayhead }
}
