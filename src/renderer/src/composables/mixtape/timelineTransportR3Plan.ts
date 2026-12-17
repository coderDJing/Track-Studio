import type { TransportPlaybackSequence } from './timelineTransportPlaybackSequence'

export const resolveSequenceFrames = (buffer: AudioBuffer, sequence: TransportPlaybackSequence) =>
  sequence.segments
    .map((segment) => {
      const startFrame = Math.max(
        0,
        Math.min(
          buffer.length,
          Math.floor((Number(segment.sourceStartSec) || 0) * buffer.sampleRate)
        )
      )
      const endFrame = Math.max(
        startFrame,
        Math.min(buffer.length, Math.ceil((Number(segment.sourceEndSec) || 0) * buffer.sampleRate))
      )
      return { startFrame, endFrame }
    })
    .filter((segment) => segment.endFrame > segment.startFrame)

export const createTransportPlanBuffer = (
  audioCtx: Pick<BaseAudioContext, 'createBuffer'>,
  buffer: AudioBuffer,
  sequence?: TransportPlaybackSequence,
  includeSingleClip = false
) => {
  if (!sequence?.segments.length || (!includeSingleClip && sequence.segments.length === 1))
    return buffer
  const segments = resolveSequenceFrames(buffer, sequence)
  if (
    segments.length === 1 &&
    segments[0].startFrame === 0 &&
    segments[0].endFrame === buffer.length
  )
    return buffer
  const frameCount = segments.reduce(
    (total, segment) => total + segment.endFrame - segment.startFrame,
    0
  )
  if (frameCount <= 0) return buffer
  const channels = Math.max(1, Math.min(2, buffer.numberOfChannels || 1))
  const planBuffer = audioCtx.createBuffer(channels, frameCount, buffer.sampleRate)
  const requestedHalfFadeFrames =
    typeof sequence.spliceCrossfadeMs === 'number' && sequence.spliceCrossfadeMs > 0
      ? Math.max(1, Math.round(((sequence.spliceCrossfadeMs / 1000) * buffer.sampleRate) / 2))
      : 0

  for (let channelIndex = 0; channelIndex < channels; channelIndex += 1) {
    const sourceChannel = buffer.getChannelData(Math.min(buffer.numberOfChannels - 1, channelIndex))
    const targetChannel = planBuffer.getChannelData(channelIndex)
    let targetOffset = 0
    const seamOffsets: number[] = []
    for (const segment of segments) {
      seamOffsets.push(targetOffset)
      targetChannel.set(sourceChannel.subarray(segment.startFrame, segment.endFrame), targetOffset)
      targetOffset += segment.endFrame - segment.startFrame
    }

    if (requestedHalfFadeFrames > 0 && segments.length > 1) {
      for (let k = 1; k < segments.length; k += 1) {
        const prev = segments[k - 1]
        const curr = segments[k]
        if (prev.endFrame === curr.startFrame) continue
        const seam = seamOffsets[k]
        const prevLen = prev.endFrame - prev.startFrame
        const currLen = curr.endFrame - curr.startFrame
        const availableOutTail = sourceChannel.length - prev.endFrame
        const availableInHead = curr.startFrame
        const halfFade = Math.min(
          requestedHalfFadeFrames,
          Math.floor(prevLen / 2),
          Math.floor(currLen / 2),
          availableOutTail,
          availableInHead
        )
        if (halfFade > 0) {
          const totalFade = halfFade * 2
          for (let j = -halfFade; j < halfFade; j += 1) {
            const phase = ((j + halfFade + 0.5) / totalFade) * (Math.PI * 0.5)
            const outSample = sourceChannel[prev.endFrame + j]
            const inSample = sourceChannel[curr.startFrame + j]
            targetChannel[seam + j] = outSample * Math.cos(phase) + inSample * Math.sin(phase)
          }
        } else {
          // Edge boundary without lookahead/preroll: short 2ms de-click ramp on both sides
          const ramp = Math.min(
            Math.max(1, Math.round(0.002 * buffer.sampleRate)),
            Math.floor(prevLen / 2),
            Math.floor(currLen / 2)
          )
          for (let r = 0; r < ramp; r += 1) {
            const g = r / ramp
            targetChannel[seam - 1 - r] *= g
            targetChannel[seam + r] *= g
          }
        }
      }
    }
  }
  return planBuffer
}
