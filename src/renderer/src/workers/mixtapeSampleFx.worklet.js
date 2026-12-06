// DSP adapted from ClubCraft crates/engine/src/fx.rs and mixer.rs at 9afec47.
// Copyright (c) 2026 The ClubCraft contributors. MIT license, see THIRD_PARTY_NOTICES.md.

const combLengths = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617]
const allpassLengths = [556, 441, 341, 225]
const reverbFeedback = 0.7 + 0.85 * 0.28
const reverbDamping = 0.35 * 0.4
const echoDamping = 0.05 + 0.3 * 0.6
const maxDelaySec = 4

class Comb {
  constructor(length) {
    this.buffer = new Float32Array(length)
    this.index = 0
    this.store = 0
  }

  process(input) {
    const output = this.buffer[this.index]
    this.store = output * (1 - reverbDamping) + this.store * reverbDamping
    this.buffer[this.index] = input + this.store * reverbFeedback
    this.index = (this.index + 1) % this.buffer.length
    return output
  }
}

class Allpass {
  constructor(length) {
    this.buffer = new Float32Array(length)
    this.index = 0
  }

  process(input) {
    const previous = this.buffer[this.index]
    this.buffer[this.index] = input + previous * 0.5
    this.index = (this.index + 1) % this.buffer.length
    return previous - input
  }
}

class ReverbChannel {
  constructor(spread) {
    const frames = (length) => Math.max(1, Math.floor(((length + spread) * sampleRate) / 44100))
    this.combs = combLengths.map((length) => new Comb(frames(length)))
    this.allpasses = allpassLengths.map((length) => new Allpass(frames(length)))
  }

  process(input) {
    let output = 0
    for (const comb of this.combs) output += comb.process(input)
    for (const allpass of this.allpasses) output = allpass.process(output)
    return output * 3
  }
}

class EchoChannel {
  constructor() {
    this.buffer = new Float32Array(Math.ceil(sampleRate * maxDelaySec) + 4)
    this.index = 0
    this.lp = 0
    this.hp = 0
  }

  process(input, delay, feedback) {
    const length = this.buffer.length
    const read = this.index + length - Math.min(length - 2, Math.max(1, delay))
    const from = Math.floor(read)
    const a = this.buffer[from % length]
    const b = this.buffer[(from + 1) % length]
    const output = a + (b - a) * (read - from)
    this.lp += (output - this.lp) * (1 - echoDamping)
    this.hp += (this.lp - this.hp) * 0.02
    this.buffer[this.index] = Math.max(-4, Math.min(4, input + (this.lp - this.hp) * feedback))
    this.index = (this.index + 1) % length
    return output
  }
}

class MixtapeSampleFxProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'active', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'echoSend', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'reverbSend', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'echoDelay', defaultValue: 0.25, minValue: 0.001, maxValue: maxDelaySec }
    ]
  }

  constructor({ processorOptions }) {
    super()
    this.echo = processorOptions.echo ? [new EchoChannel(), new EchoChannel()] : null
    this.reverb = processorOptions.reverb ? [new ReverbChannel(0), new ReverbChannel(23)] : null
    this.delayFrames = null
    this.delayCoefficient = 1 - Math.exp(-1 / (0.05 * sampleRate))
    this.closed = false
    this.port.onmessage = () => {
      this.closed = true
    }
  }

  process(inputs, outputs, params) {
    if (this.closed) return false
    const { active, echoSend, reverbSend, echoDelay } = params
    if (active.length === 1 && !active[0]) return true
    const [input] = inputs
    const [left, right = left] = input
    const [outLeft, outRight] = outputs[0]
    for (let i = 0; i < outLeft.length; i++) {
      if (!active[active.length === 1 ? 0 : i]) continue
      const dryLeft = left?.[i] ?? 0
      const dryRight = right?.[i] ?? 0
      let wetLeft = 0
      let wetRight = 0
      if (this.echo) {
        const send = echoSend[echoSend.length === 1 ? 0 : i]
        const target = echoDelay[echoDelay.length === 1 ? 0 : i] * sampleRate
        this.delayFrames ??= target
        this.delayFrames += (target - this.delayFrames) * this.delayCoefficient
        const feedback = 0.3 + 0.5 * send
        wetLeft += this.echo[0].process(dryLeft * send, this.delayFrames, feedback)
        wetRight += this.echo[1].process(dryRight * send, this.delayFrames, feedback)
      }
      if (this.reverb) {
        const send = reverbSend[reverbSend.length === 1 ? 0 : i]
        const mono = (dryLeft + dryRight) * 0.015 * send
        wetLeft += this.reverb[0].process(mono)
        wetRight += this.reverb[1].process(mono)
      }
      outLeft[i] = wetLeft
      outRight[i] = wetRight
    }
    return true
  }
}

registerProcessor('mixtape-sample-fx', MixtapeSampleFxProcessor)
