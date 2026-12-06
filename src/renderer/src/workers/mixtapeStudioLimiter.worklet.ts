import { MixtapeStudioLimiter } from '../../../shared/mixtapeStudioLimiter'

declare const sampleRate: number
declare class AudioWorkletProcessor {
  port: MessagePort
}
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void

class StudioLimiterProcessor extends AudioWorkletProcessor {
  private readonly limiter = new MixtapeStudioLimiter(sampleRate)
  private closed = false

  constructor() {
    super()
    this.port.onmessage = () => {
      this.closed = true
    }
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]) {
    if (this.closed) return false
    const [input] = inputs
    const [left, right = left] = input
    const [outLeft, outRight] = outputs[0]
    for (let i = 0; i < outLeft.length; i++) {
      this.limiter.process(left?.[i] ?? 0, right?.[i] ?? 0)
      outLeft[i] = this.limiter.left
      outRight[i] = this.limiter.right
    }
    return true
  }
}

registerProcessor('mixtape-studio-limiter', StudioLimiterProcessor)
