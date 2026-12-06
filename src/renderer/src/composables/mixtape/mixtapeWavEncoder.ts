import type { MixtapeWavDepth } from '@shared/mixtapeWav'
import { t } from '@renderer/utils/translate'
const WAV_ENCODE_CHUNK_FRAMES = 8192,
  WAV_ENCODE_YIELD_INTERVAL_MS = 12
const writeWavText = (view: DataView, offset: number, value: string) => {
  for (let index = 0; index < value.length; index += 1) {
    view.setUint8(offset + index, value.charCodeAt(index))
  }
}

export const encodeAudioBufferToWav = async (
  audioBuffer: Pick<AudioBuffer, 'numberOfChannels' | 'length' | 'sampleRate' | 'getChannelData'>,
  channels: number,
  options?: {
    bitDepth?: MixtapeWavDepth
    onProgress?: (doneFrames: number, totalFrames: number) => void
    shouldAbort?: () => boolean
  }
): Promise<Uint8Array> => {
  const sourceChannels = Math.max(1, Math.floor(audioBuffer.numberOfChannels || 1))
  const outputChannels = Math.max(1, Math.min(2, Math.floor(channels || sourceChannels)))
  const frameCount = Math.max(0, Math.floor(audioBuffer.length || 0))
  const sampleRate = Math.max(1, Math.floor(audioBuffer.sampleRate || 44100))
  const bitDepth = options?.bitDepth ?? 16
  const isFloat = bitDepth === 32
  const bytesPerSample = bitDepth / 8
  const dataOffset = isFloat ? 58 : 44
  const blockAlign = outputChannels * bytesPerSample
  const dataSize = frameCount * blockAlign
  const padding = dataSize % 2
  if (dataOffset - 8 + dataSize + padding > 0xffffffff) throw new Error(t('mixtape.wavTooLarge'))
  const buffer = new ArrayBuffer(dataOffset + dataSize + padding)
  const view = new DataView(buffer)

  writeWavText(view, 0, 'RIFF')
  view.setUint32(4, dataOffset - 8 + dataSize + padding, true)
  writeWavText(view, 8, 'WAVE')
  writeWavText(view, 12, 'fmt ')
  view.setUint32(16, isFloat ? 18 : 16, true)
  view.setUint16(20, isFloat ? 3 : 1, true)
  view.setUint16(22, outputChannels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * blockAlign, true)
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, bytesPerSample * 8, true)
  if (isFloat) {
    view.setUint16(36, 0, true)
    writeWavText(view, 38, 'fact')
    view.setUint32(42, 4, true)
    view.setUint32(46, frameCount, true)
  }
  writeWavText(view, dataOffset - 8, 'data')
  view.setUint32(dataOffset - 4, dataSize, true)

  const channelData: Float32Array[] = []
  for (let channelIndex = 0; channelIndex < sourceChannels; channelIndex += 1) {
    channelData.push(audioBuffer.getChannelData(channelIndex))
  }
  // 直接写 Int16 视图：DataView.setInt16 逐样本调用在整段混音上是编码耗时的主因。
  const pcmView = bytesPerSample === 2 ? new Int16Array(buffer, dataOffset) : undefined
  const pcmBytes = new Uint8Array(buffer, dataOffset)
  const monoSource = sourceChannels === 1

  let pcmIndex = 0
  let frameIndex = 0
  let lastYieldAt = performance.now()
  while (frameIndex < frameCount) {
    const chunkEnd = Math.min(frameCount, frameIndex + WAV_ENCODE_CHUNK_FRAMES)
    for (; frameIndex < chunkEnd; frameIndex += 1) {
      for (let channelIndex = 0; channelIndex < outputChannels; channelIndex += 1) {
        const sourceIndex = monoSource ? 0 : Math.min(sourceChannels - 1, channelIndex)
        const sample = channelData[sourceIndex]?.[frameIndex] ?? 0
        const clamped = Math.max(-1, Math.min(1, sample))
        if (isFloat) {
          view.setFloat32(dataOffset + 4 * pcmIndex, sample, true)
        } else if (pcmView) {
          pcmView[pcmIndex] = Math.round(clamped * (clamped < 0 ? 0x8000 : 0x7fff))
        } else {
          const value = Math.round(clamped * (clamped < 0 ? 0x800000 : 0x7fffff))
          const byte = pcmIndex * 3
          pcmBytes[byte] = value
          pcmBytes[byte + 1] = value >> 8
          pcmBytes[byte + 2] = value >> 16
        }
        pcmIndex += 1
      }
    }
    options?.onProgress?.(frameIndex, frameCount)
    if (frameIndex >= frameCount) break
    if (options?.shouldAbort?.()) throw new Error('mixtape.outputCancelled')
    if (performance.now() - lastYieldAt < WAV_ENCODE_YIELD_INTERVAL_MS) continue
    await new Promise((r) => setTimeout(r, 0))
    lastYieldAt = performance.now()
  }
  if (frameCount <= 0) {
    options?.onProgress?.(0, 0)
  }
  return new Uint8Array(buffer)
}
