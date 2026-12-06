import { MixtapeStudioLimiter } from '@shared/mixtapeStudioLimiter'
import limiterWorkletUrl from '../../workers/mixtapeStudioLimiter.worklet?worker&url'

const installed = new WeakMap<AudioContext, Promise<void>>()

export async function createStudioLimiter(context: AudioContext, destination: AudioNode) {
  let worklet = installed.get(context)
  if (!worklet) {
    worklet = context.audioWorklet.addModule(limiterWorkletUrl).catch((error: unknown) => {
      installed.delete(context)
      throw error
    })
    installed.set(context, worklet)
  }
  await worklet
  const node = new AudioWorkletNode(context, 'mixtape-studio-limiter', {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [2]
  })
  node.connect(destination)
  return {
    node,
    dispose() {
      node.disconnect()
      node.port.postMessage('close')
      node.port.close()
    }
  }
}

export async function applyStudioLimiterToBuffer(audio: AudioBuffer, shouldAbort: () => boolean) {
  const limiter = new MixtapeStudioLimiter(audio.sampleRate)
  const left = audio.getChannelData(0)
  const right = audio.getChannelData(1)
  const end = audio.length + limiter.latency
  for (let i = 0; i < end; i++) {
    limiter.process(left[i] ?? 0, right[i] ?? 0)
    const index = i - limiter.latency
    if (index >= 0) {
      left[index] = limiter.left
      right[index] = limiter.right
    }
    if ((i & 65535) === 0) {
      if (shouldAbort()) throw new Error('mixtape.outputCancelled')
      if (i) await new Promise<void>((resolve) => setTimeout(resolve, 0))
    }
  }
}
