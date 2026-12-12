export {}
declare const sampleRate: number
declare const currentFrame: number
declare class AudioWorkletProcessor {
  port: MessagePort
}
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void

// The output stays silent. Never route the microphone back to the speakers.
class StudioInputProcessor extends AudioWorkletProcessor {
  private from = Infinity
  private left = new Float32Array(4096)
  private right = new Float32Array(4096)
  private filled = 0
  private peak = 0
  private nextMeter = 0
  private closed = false
  constructor() {
    super()
    this.port.onmessage = ({ data }) => {
      if (data === 'stop') this.finish()
      else if (Number.isFinite(data)) this.from = Math.round(data * sampleRate)
    }
  }
  private flush() {
    if (!this.filled) return
    const left = this.left.slice(0, this.filled)
    const right = this.right.slice(0, this.filled)
    this.port.postMessage({ left, right }, [left.buffer, right.buffer])
    this.filled = 0
  }
  private finish() {
    if (this.closed) return
    this.closed = true
    this.flush()
    this.port.postMessage({ done: true })
  }
  process(inputs: Float32Array[][], outputs: Float32Array[][]) {
    if (this.closed) return false
    const [l, r = l] = inputs[0]
    for (let i = 0; i < outputs[0][0].length; i++) {
      const a = l?.[i] ?? 0,
        b = r?.[i] ?? 0
      this.peak = Math.max(this.peak, Math.abs(a), Math.abs(b))
      if (currentFrame + i < this.from) continue
      if (currentFrame + i >= this.from + 360 * sampleRate) {
        this.finish()
        return false
      }
      this.left[this.filled] = a
      this.right[this.filled++] = b
      if (this.filled === this.left.length) this.flush()
    }
    if (currentFrame >= this.nextMeter) {
      this.port.postMessage({ peak: this.peak, time: currentFrame / sampleRate })
      this.nextMeter = currentFrame + sampleRate / 25
      this.peak = 0
    }
    return true
  }
}
registerProcessor('mixtape-studio-input', StudioInputProcessor)
