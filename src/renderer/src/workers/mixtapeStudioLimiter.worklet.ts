import { StudioChannelDynamics, StudioDynamics } from '../../../shared/mixtapeStudioDynamics'
import { normalizeStudioMaster } from '../../../shared/mixtapeStudioMaster'

declare const sampleRate: number
declare class AudioWorkletProcessor {
  port: MessagePort
}
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void

class TrackChannelProcessor extends AudioWorkletProcessor {
  private readonly channel: StudioChannelDynamics
  private closed = false
  private frames = 0
  private peak = 0
  private readonly meter: boolean
  constructor(options?: AudioWorkletNodeOptions) {
    super()
    const params = options?.processorOptions
    this.channel = new StudioChannelDynamics(sampleRate, params.channel)
    this.meter = params.meter
    this.port.onmessage = ({ data }) => {
      if (data === 'close') this.closed = true
      else this.channel.set(data)
    }
  }
  process(inputs: Float32Array[][], outputs: Float32Array[][]) {
    if (this.closed) return false
    const [left, right = left] = inputs[0]
    if (!left) return true
    const [l, r] = outputs[0]
    for (let i = 0; i < l.length; i++) {
      this.channel.process(left[i], right[i])
      l[i] = this.channel.left
      r[i] = this.channel.right
      if (this.meter) this.peak = Math.max(this.peak, Math.abs(l[i]), Math.abs(r[i]))
    }
    if (this.meter && (this.frames += l.length) >= sampleRate / 20) {
      this.port.postMessage(this.peak)
      // Hold transients long enough to read between beats (about 24 dB/s).
      this.frames = 0
      this.peak = this.peak < 0.001 ? 0 : this.peak * 0.87
    }
    return true
  }
}
registerProcessor('mixtape-track-channel', TrackChannelProcessor)

class StudioLimiterProcessor extends AudioWorkletProcessor {
  private readonly limiter: StudioDynamics
  private meterFrames = 0
  private limiting = 0
  private reduction = 0
  private closed = false

  constructor(options?: AudioWorkletNodeOptions) {
    super()
    this.limiter = new StudioDynamics(sampleRate, normalizeStudioMaster(options?.processorOptions))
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
    this.limiting = Math.max(this.limiting, this.limiter.limiting)
    this.reduction = Math.max(this.reduction, this.limiter.reduction)
    this.meterFrames += outLeft.length
    if (this.meterFrames >= sampleRate / 20) {
      this.port.postMessage({ compressor: this.reduction, limiter: this.limiting })
      this.reduction = this.limiting = this.meterFrames = 0
    }
    return true
  }
}

registerProcessor('mixtape-studio-limiter', StudioLimiterProcessor)

declare const currentFrame: number
class MasterInsert extends AudioWorkletProcessor {
  private start = Infinity
  private frames = 0
  private input: Float32Array
  private readonly packet: number
  private readonly delay: number
  private readonly ready: Float32Array[] = []
  private closed = false
  constructor(options?: AudioWorkletNodeOptions) {
    super()
    this.packet = options?.processorOptions.packet
    this.delay = options?.processorOptions.delay
    this.input = new Float32Array(this.packet * 2)
    this.port.onmessage = ({ data }) => {
      if (data === 'close') this.closed = true
      else if (typeof data === 'number') this.start = data
      else this.ready.push(data)
    }
  }
  process(inputs: Float32Array[][], outputs: Float32Array[][]) {
    if (this.closed) return false
    const [left, right = left] = inputs[0]
    const [l, r] = outputs[0]
    for (let i = Math.max(0, this.start - currentFrame); i < l.length; i++) {
      const index = this.frames % this.packet
      this.input[2 * index] = left?.[i] ?? 0
      this.input[2 * index + 1] = right?.[i] ?? 0
      if (this.frames >= this.delay) {
        const wet = this.ready[0]
        if (!wet) {
          this.port.postMessage('late')
          this.closed = true
          return false
        }
        l[i] = wet[2 * index]
        r[i] = wet[2 * index + 1]
        if (index === this.packet - 1) this.ready.shift()
      }
      this.frames++
      if (index === this.packet - 1) {
        const samples = this.input
        this.port.postMessage({ offset: this.frames - this.packet, samples }, [
          samples.buffer as ArrayBuffer
        ])
        this.input = new Float32Array(this.packet * 2)
      }
    }
    return true
  }
}
registerProcessor('mixtape-master-insert', MasterInsert)
