// DSP adapted from ClubCraft crates/engine/src/fx.rs and mixer.rs at 9afec47.
// Copyright (c) 2026 The ClubCraft contributors. MIT license, see THIRD_PARTY_NOTICES.md.

const combLengths = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617]
const allpassLengths = [556, 441, 341, 225]
const reverbFeedback = 0.7 + 0.85 * 0.28
const reverbDamping = 0.35 * 0.4
const echoDamping = 0.05 + 0.3 * 0.6
const maxDelaySec = 4

class Comb {
  constructor(length, feedback, damping) {
    this.feedback = feedback
    this.damping = damping
    this.buffer = new Float32Array(length)
    this.index = 0
    this.store = 0
  }

  process(input) {
    const output = this.buffer[this.index]
    this.store = output * (1 - this.damping) + this.store * this.damping
    this.buffer[this.index] = input + this.store * this.feedback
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
  constructor(spread, room) {
    const scale = room === 'hall' ? 1.53 : room === 'room' ? 0.56 : 1
    const feedback = room === 'room' ? 0.81 : room === 'hall' ? 0.912 : reverbFeedback
    const damping = room === 'room' ? 0.29 : room === 'hall' ? 0.18 : reverbDamping
    const frames = (length) =>
      Math.max(1, Math.floor(((length * scale + spread) * sampleRate) / 44100))
    this.combs = combLengths.map((length) => new Comb(frames(length), feedback, damping))
    this.allpasses = allpassLengths.map((length) => new Allpass(frames(length)))
  }

  process(input) {
    let output = 0
    for (const comb of this.combs) output += comb.process(input)
    for (const allpass of this.allpasses) output = allpass.process(output)
    return output * 3
  }
}

// Fast, bright plate reflections in parallel with a wider, slower hall.
class PlateHallChannel {
  constructor(spread) {
    const frames = (length) => Math.max(1, Math.round(((length + spread) * sampleRate) / 44100))
    this.diffusers = [149, 211, 307].map((length) => new Allpass(frames(length)))
    this.plate = [397, 487, 569, 641, 733, 827].map(
      (length) => new Comb(frames(length), 0.79, 0.09)
    )
    this.hall = new ReverbChannel(spread, 'hall')
  }

  process(input) {
    let early = input
    for (const stage of this.diffusers) early = stage.process(early)
    let sum = 0
    for (const comb of this.plate) sum += comb.process(early)
    return sum * 1.6 + this.hall.process(input) * 0.78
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
      { name: 'echoBands', defaultValue: 7, minValue: 1, maxValue: 7 },
      { name: 'reverbBands', defaultValue: 7, minValue: 1, maxValue: 7 },
      { name: 'echoSend', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'reverbSend', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'echoDelay', defaultValue: 0.25, minValue: 0.001, maxValue: maxDelaySec }
    ]
  }

  constructor({ processorOptions }) {
    super()
    this.echo = processorOptions.echo ? [new EchoChannel(), new EchoChannel()] : null
    const room = processorOptions.room
    this.verbName = room ?? 'reverb'
    this.route = processorOptions.routeBands
    this.lo = new Float64Array(2)
    this.hi = new Float64Array(2)
    this.loCoeff = 1 - Math.exp((-2 * Math.PI * 175) / sampleRate)
    this.hiCoeff = 1 - Math.exp((-2 * Math.PI * 3000) / sampleRate)
    this.verbLo = 0
    this.verbHi = 0
    this.lowCut = 1 - Math.exp((-2 * Math.PI * 600) / sampleRate)
    this.highCut = 1 - Math.exp((-2 * Math.PI * 4200) / sampleRate)
    this.reverb = processorOptions.reverb
      ? room === 'plateHall'
        ? [new PlateHallChannel(0), new PlateHallChannel(23)]
        : [new ReverbChannel(0, room), new ReverbChannel(23, room)]
      : null
    this.delayFrames = null
    this.delayCoefficient = 1 - Math.exp(-1 / (0.05 * sampleRate))
    this.closed = false
    this.port.onmessage = ({ data }) => {
      if (data === 'close') this.closed = true
      else if (data?.effect === 'echo') {
        this.echoOverride = data.value
        this.echoMask = data.bands
      } else if (data?.effect === this.verbName) {
        this.reverbOverride = data.value
        this.reverbMask = data.bands
      }
    }
  }

  band(x, ch, mask) {
    if (mask === 7) return x
    const a = this.lo[ch],
      b = this.hi[ch]
    return (mask & 1 ? a : 0) + (mask & 2 ? b - a : 0) + (mask & 4 ? x - b : 0)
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
      if (this.route || this.echoMask || this.reverbMask) {
        this.lo[0] += this.loCoeff * (dryLeft - this.lo[0])
        this.lo[1] += this.loCoeff * (dryRight - this.lo[1])
        this.hi[0] += this.hiCoeff * (dryLeft - this.hi[0])
        this.hi[1] += this.hiCoeff * (dryRight - this.hi[1])
      }
      let wetLeft = 0
      let wetRight = 0
      if (this.echo) {
        const send = this.echoOverride ?? echoSend[echoSend.length === 1 ? 0 : i]
        const target = echoDelay[echoDelay.length === 1 ? 0 : i] * sampleRate
        this.delayFrames ??= target
        this.delayFrames += (target - this.delayFrames) * this.delayCoefficient
        const feedback = 0.3 + 0.5 * send
        const mask =
          this.echoMask ??
          (this.route ? params.echoBands[params.echoBands.length === 1 ? 0 : i] : 7)
        wetLeft += this.echo[0].process(
          this.band(dryLeft, 0, mask) * send,
          this.delayFrames,
          feedback
        )
        wetRight += this.echo[1].process(
          this.band(dryRight, 1, mask) * send,
          this.delayFrames,
          feedback
        )
      }
      if (this.reverb) {
        const send = this.reverbOverride ?? reverbSend[reverbSend.length === 1 ? 0 : i]
        const mask =
          this.reverbMask ??
          (this.route ? params.reverbBands[params.reverbBands.length === 1 ? 0 : i] : 7)
        let mono = (this.band(dryLeft, 0, mask) + this.band(dryRight, 1, mask)) * 0.015 * send
        if (this.verbName === 'reverbFilter') {
          this.verbLo += this.lowCut * (mono - this.verbLo)
          this.verbHi += this.highCut * (mono - this.verbHi)
          mono = this.verbHi - this.verbLo
        }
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
