// Stereo inserts run on the transport clock, so all channels share musical phase.
// Allocate delay lines and per-channel filter state once, outside process().
const tau = Math.PI * 2
const coefficient = (seconds) => 1 - Math.exp(-1 / (sampleRate * seconds))
const mixSlew = coefficient(0.003)
const gateSlew = coefficient(0.002)
const attack = coefficient(0.005)
const release = coefficient(0.14)
const bassCoeff = coefficient(1 / (tau * 125))
const highCoeff = coefficient(1 / (tau * 4200))

class DelayLine {
  constructor(seconds = 0.05) {
    this.line = new Float32Array(Math.ceil(sampleRate * seconds) + 4)
    this.cursor = 0
  }
  read(sec) {
    const n = this.line.length
    let pos = this.cursor - sec * sampleRate
    if (pos < 0) pos += n
    const i = Math.floor(pos)
    return this.line[i] + (this.line[(i + 1) % n] - this.line[i]) * (pos - i)
  }
  write(value) {
    this.line[this.cursor] = value
    this.cursor = (this.cursor + 1) % this.line.length
  }
  step(input, sec, feedback = 0) {
    const delayed = this.read(sec)
    this.write(input + feedback * delayed)
    return delayed
  }
}
class Channel {
  constructor(name) {
    if (
      name === 'pitch' ||
      name === 'vocalThicken' ||
      name === 'flanger' ||
      name === 'chorus' ||
      name === 'haas'
    )
      this.delay = new DelayLine()
    if (name === 'phaser') this.poles = new Float64Array(6)
    this.body = 0
    this.memory = 0
    this.hold = 0
  }
  process(name, x, phase, side, depth, period) {
    switch (name) {
      case 'filterLfo': {
        const sweep = 0.5 + 0.5 * Math.sin(phase / (period ?? 4))
        const cutoff = 115 * 85 ** sweep
        const g = Math.tan(Math.PI * Math.min(0.43, cutoff / sampleRate))
        const band = (this.body + g * (x - this.memory)) / (1 + g * (g + 0.86))
        const low = this.memory + g * band
        this.body = 2 * band - this.body
        this.memory = 2 * low - this.memory
        return low
      }
      case 'flanger': {
        const time = 0.00045 + 0.0028 * (1 + Math.sin(phase / (period ?? 8) + side * 0.6))
        return x * 0.64 + 0.58 * this.delay.step(x, time, 0.32)
      }
      case 'chorus': {
        const time =
          0.017 +
          0.003 * Math.sin(phase / (period ?? 5) + side * 2.2) +
          0.0013 * Math.cos(phase / ((period ?? 5) * 0.6) + side)
        return x * 0.78 + this.delay.step(x, time) * 0.48
      }
      case 'phaser': {
        const hz = 270 * 8 ** (0.5 + 0.5 * Math.sin(phase / (period ?? 8) + side * 0.5))
        const g = Math.tan((Math.PI * hz) / sampleRate),
          a = (g - 1) / (g + 1)
        let y = x
        for (let i = 0; i < this.poles.length; i++) {
          const next = a * y + this.poles[i]
          this.poles[i] = y - a * next
          y = next
        }
        return 0.56 * (x + y)
      }
      case 'haas':
        return side ? this.delay.step(x, 0.012) : x
      case 'vocalPolish': {
        this.body += bassCoeff * (x - this.body)
        this.memory += highCoeff * (x - this.memory)
        const presence = x - this.body * 0.75 + 0.45 * (x - this.memory)
        return 0.87 * Math.tanh(1.6 * presence)
      }
      case 'vocalThicken': {
        const sec = side
          ? 0.026 + 0.0025 * Math.sin(3.8 * phase)
          : 0.017 + 0.002 * Math.cos(4.2 * phase)
        return x * 0.94 + this.delay.step(x, sec) * 0.37
      }
      case 'crusher': {
        if (--this.hold <= 0) {
          const steps = 2 ** (11 - Math.round(8 * depth))
          this.memory = Math.round(x * steps) / steps
          this.hold = 1 + Math.floor(12 * depth)
        }
        return this.memory
      }
      case 'overdrive':
        return 0.62 * Math.tanh(3.4 * x)
      case 'distortion':
        return Math.max(-0.55, Math.min(0.55, x * 6))
      case 'bassBoost':
        this.memory += bassCoeff * (x - this.memory)
        return x + 0.85 * this.memory
      case 'exciter': {
        this.memory += highCoeff * (x - this.memory)
        const bright = x - this.memory
        return x + 0.23 * (Math.tanh(3.6 * bright) - bright)
      }
      default:
        return x
    }
  }
}

class Automation {
  constructor(name, windows) {
    this.name = name
    this.spans = windows
      .filter((w) => w.lanes[name])
      .map((w) => ({ ...w, curve: w.lanes[name], index: 0, beat: 0 }))
    this.progress = 0
    this.bands = 7
    if (this.spans.some((w) => w.bands?.[name])) {
      this.splitL = new SplitBands()
      this.splitR = new SplitBands()
    }
    this.gateWidth = 0.5
    this.pitch = 7
    this.feedbackScale = 1
    this.beatSeconds = 0.5
    this.amount = 0
    this.phase = 0
    this.l = 0
    this.r = 0
  }
  target(sec) {
    for (let n = this.spans.length - 1; n >= 0; n--) {
      const span = this.spans[n]
      if (sec < span.start || sec >= span.end) continue
      this.periodBeats = this.periodOverride ?? span.periods?.[this.name]
      this.progress = (sec - span.start) / (span.end - span.start)
      this.bands = this.bandOverride ?? span.bands?.[this.name] ?? 7
      this.delay = span.delays?.[this.name]
      const { beats, curve } = span
      if (beats.length >= 2) {
        while (span.beat + 2 < beats.length && beats[span.beat + 1] <= sec) span.beat++
        const i = span.beat
        this.beatSeconds = beats[i + 1] - beats[i]
        const origin = this.name === 'trans' ? (span.beatOrigin ?? 0) : 0
        this.phase = tau * (origin + i + (sec - beats[i]) / this.beatSeconds)
      }
      if (this.override !== undefined) {
        this.gateWidth = this.widthOverride ?? 0.5
        this.pitch = this.pitchOverride ?? 7
        return this.override
      }
      while (span.index + 2 < curve.length && curve[span.index + 1].sec <= sec) span.index++
      const a = curve[span.index],
        b = curve[span.index + 1]
      if (!b || b.sec === a.sec) return a.amount
      const t = Math.min(1, Math.max(0, (sec - a.sec) / (b.sec - a.sec)))
      if (this.name === 'trans') {
        const from = a.gateWidth ?? 0.5
        this.gateWidth = from + ((b.gateWidth ?? 0.5) - from) * t
      }
      if (this.name === 'pitch') {
        const start = a.pitch ?? 7
        this.pitch = start + ((b.pitch ?? 7) - start) * t
      }
      if (this.delay) {
        const from = a.feedbackScale ?? 1
        this.feedbackScale = from + ((b.feedbackScale ?? 1) - from) * t
      }
      return a.amount + (b.amount - a.amount) * t
    }
    return 0
  }
}
// Complementary bands sum to the input. Use one detector per stereo pair.
class SplitBands {
  constructor() {
    this.low = this.mid = this.high = this.treble = 0
    this.lo = coefficient(1 / (tau * 175))
    this.hi = coefficient(1 / (tau * 3000))
  }
  routed(x, bands) {
    this.split(x)
    return (bands & 1 ? this.low : 0) + (bands & 2 ? this.mid : 0) + (bands & 4 ? this.high : 0)
  }
  split(x) {
    this.low += this.lo * (x - this.low)
    this.treble += this.hi * (x - this.treble)
    this.mid = this.treble - this.low
    this.high = x - this.treble
  }
}
class CompBand {
  constructor(threshold) {
    this.level = 0
    this.threshold = threshold
  }
  gain(l, r) {
    const peak = Math.max(Math.abs(l), Math.abs(r))
    this.level += (peak > this.level ? attack : release) * (peak - this.level)
    const ratio = this.level / this.threshold
    return ratio > 1 ? ratio ** -0.73 : 1 + Math.min(0.8, 3 * ratio) * (1 - ratio)
  }
}
class Insert extends Automation {
  constructor(name, windows) {
    super(name, windows)
    this.left = new Channel(name)
    this.right = new Channel(name)
    if (name === 'reverser' || name === 'slipRoll' || name === 'spinback') {
      this.historyL = new DelayLine(3)
      this.historyR = new DelayLine(3)
      this.written = 0
    }
    if (name === 'slipRoll') {
      const cap = Math.ceil(sampleRate * 2.5)
      this.rollBufL = new Float32Array(cap)
      this.rollBufR = new Float32Array(cap)
      this.rollActive = false
      this.rollLen = 0
      this.rollPos = 0
    }
    if (name === 'spinback') {
      this.spinActive = false
      this.spinLag = 1
      this.spinElapsed = 0
    }
    if (['multiband', 'voiceOver', 'dualFilter', 'toneBulk'].includes(name)) {
      this.bandsL = new SplitBands()
      this.bandsR = new SplitBands()
      this.low = new CompBand(0.25)
      this.mid = new CompBand(0.17)
      this.high = new CompBand(0.09)
    }
    this.envelope = 0
    this.gate = 1
    this.angle = 0
    this.partial = 0
    this.shiftPhase = 0
    this.shiftRatio = undefined
    this.vocalPhase = 0
    this.air = 0
    this.seed = 912371
  }
  step(l, r, sec) {
    if (this.historyL) {
      this.historyL.write(l)
      this.historyR.write(r)
      this.written++
    }
    const goal = this.target(sec)
    this.amount += mixSlew * (goal - this.amount)
    const k = this.amount
    if (k < 0.000001 && goal === 0) {
      this.rollActive = false
      this.spinActive = false
      this.l = l
      this.r = r
      return
    }
    const dryL = l,
      dryR = r
    if (this.bands !== 7) {
      l = this.splitL.routed(l, this.bands)
      r = this.splitR.routed(r, this.bands)
    }
    let a, b
    switch (this.name) {
      case 'pitch': {
        // Both channels share the same two moving taps. Fade the wrapping tap to silence.
        const ratio = 2 ** (this.pitch / 12)
        if (this.shiftRatio === undefined) this.shiftRatio = ratio
        this.shiftRatio += mixSlew * (ratio - this.shiftRatio)
        const span = 0.042
        this.shiftPhase = (1 + this.shiftPhase + (1 - this.shiftRatio) / (span * sampleRate)) % 1
        const u = this.shiftPhase,
          v = (u + 0.5) % 1
        const w = 0.5 - 0.5 * Math.cos(tau * u)
        const x = 0.001 + u * span,
          y = 0.001 + v * span
        const wet = Math.min(1, Math.abs(1 - this.shiftRatio) * 100)
        a = l + wet * (w * this.left.delay.read(x) + (1 - w) * this.left.delay.read(y) - l)
        b = r + wet * (w * this.right.delay.read(x) + (1 - w) * this.right.delay.read(y) - r)
        this.left.delay.write(l)
        this.right.delay.write(r)
        break
      }
      case 'vocalThicken': {
        this.vocalPhase = (this.vocalPhase + 1 / sampleRate) % (tau * 5)
        a = this.left.process(this.name, l, this.vocalPhase, 0, k)
        b = this.right.process(this.name, r, this.vocalPhase, 1, k)
        break
      }
      case 'reverser': {
        // Read the preceding half beat in reverse, fading through dry at the splice.
        const period = Math.min(1.48, this.beatSeconds * 0.5)
        const u = ((2 * this.phase) / tau) % 1
        const delay = 2 * u * period + 1 / sampleRate
        const fade = Math.min(
          1,
          (Math.min(u, 1 - u) * period) / 0.004,
          Math.max(0, (this.written / sampleRate - delay) / 0.004)
        )
        a = l + fade * (this.historyL.read(delay) - l)
        b = r + fade * (this.historyR.read(delay) - r)
        break
      }
      case 'slipRoll': {
        const beatSpan = this.periodBeats ?? 0.5
        const targetLen = Math.max(
          128,
          Math.min(this.rollBufL.length, Math.round(this.beatSeconds * beatSpan * sampleRate))
        )
        if (!this.rollActive && goal > 0.01) {
          this.rollActive = true
          this.rollLen = targetLen
          this.rollPos = 0
          const avail = Math.min(this.written, this.rollLen)
          for (let i = 0; i < this.rollLen; i++) {
            const delaySec = (this.rollLen - i) / sampleRate
            if (i < this.rollLen - avail) {
              this.rollBufL[i] = 0
              this.rollBufR[i] = 0
            } else {
              this.rollBufL[i] = this.historyL.read(delaySec)
              this.rollBufR[i] = this.historyR.read(delaySec)
            }
          }
        } else if (this.rollActive && targetLen !== this.rollLen) {
          this.rollLen = Math.min(targetLen, this.rollBufL.length)
          if (this.rollPos >= this.rollLen) this.rollPos %= this.rollLen
        }
        if (this.rollActive && this.rollLen > 0) {
          const pos = this.rollPos
          const xfade = Math.min(Math.floor(sampleRate * 0.004), Math.floor(this.rollLen * 0.25))
          let sL = this.rollBufL[pos]
          let sR = this.rollBufR[pos]
          if (xfade > 0 && pos < xfade) {
            const blend = pos / xfade
            const tailIdx = this.rollLen - xfade + pos
            sL = this.rollBufL[tailIdx] * (1 - blend) + sL * blend
            sR = this.rollBufR[tailIdx] * (1 - blend) + sR * blend
          }
          a = sL
          b = sR
          this.rollPos = (pos + 1) % this.rollLen
        } else {
          a = l
          b = r
        }
        break
      }
      case 'spinback': {
        if (!this.spinActive && goal > 0.01) {
          this.spinActive = true
          this.spinLag = 1
          this.spinElapsed = 0
        }
        if (this.spinActive) {
          const t = this.spinElapsed / sampleRate
          const ramp = Math.min(1, t / 0.14)
          const damp = Math.max(0, 1 - t / 0.72)
          const speed = (1.15 + 3.65 * ramp) * (0.25 + 0.75 * damp)
          this.spinLag += 1 + speed
          this.spinElapsed++
          const maxLag = Math.min(this.written - 2, sampleRate * 2.9)
          if (maxLag > 2 && this.spinLag < maxLag && damp > 0.001) {
            const delaySec = this.spinLag / sampleRate
            const env = Math.min(1, t / 0.008) * damp * damp
            a = this.historyL.read(delaySec) * env
            b = this.historyR.read(delaySec) * env
          } else {
            a = 0
            b = 0
          }
        } else {
          a = l
          b = r
        }
        break
      }
      case 'multiband':
      case 'voiceOver':
      case 'toneBulk':
      case 'dualFilter': {
        const x = this.bandsL,
          y = this.bandsR
        x.split(l)
        y.split(r)
        if (this.name === 'dualFilter') {
          a = x.mid
          b = y.mid
        } else if (this.name === 'toneBulk') {
          a = l + 0.32 * Math.tanh(1.7 * x.low + 0.65 * x.mid)
          b = r + 0.32 * Math.tanh(1.7 * y.low + 0.65 * y.mid)
        } else if (this.name === 'voiceOver') {
          const center = 0.5 * (x.mid + y.mid)
          a = 0.5 * (l - 0.65 * center)
          b = 0.5 * (r - 0.65 * center)
        } else {
          const low = this.low.gain(x.low, y.low)
          const mid = this.mid.gain(x.mid, y.mid)
          const high = this.high.gain(x.high, y.high)
          a = x.low * low + x.mid * mid + x.high * high
          b = y.low * low + y.mid * mid + y.high * high
        }
        break
      }
      case 'autopan': {
        const direction = Math.sin(this.phase / (this.periodBeats ?? 4))
        a = l * Math.sqrt(1 - direction)
        b = r * Math.sqrt(1 + direction)
        break
      }
      case 'trans': {
        const cycle = this.phase / (tau * (this.periodBeats ?? 0.5))
        const open = cycle - Math.floor(cycle) < this.gateWidth
        this.gate += gateSlew * ((open ? 1 : 0) - this.gate)
        a = l * this.gate
        b = r * this.gate
        break
      }
      case 'gate':
        this.gate +=
          gateSlew * ((Math.sin(this.phase / (this.periodBeats ?? 0.5)) >= 0 ? 1 : 0) - this.gate)
        a = l * this.gate
        b = r * this.gate
        break
      case 'builder':
      case 'groove': {
        // Divide the beat more finely in each quarter of the build.
        const groove = this.name === 'groove'
        const rate = 1 << Math.min(3, Math.floor(this.progress * 4))
        const pulse = groove
          ? 0.5 + 0.5 * Math.cos(2 * this.phase + 1.25 * Math.sin(this.phase))
          : Math.sin(rate * this.phase) >= -0.25
            ? 1
            : 0.05
        this.gate += gateSlew * (pulse - this.gate)
        const freq = groove ? 95 : 60 * 28 ** this.progress
        const c = 1 - Math.exp((-tau * freq) / sampleRate)
        this.left.memory += c * (l - this.left.memory)
        this.right.memory += c * (r - this.right.memory)
        a = (l - this.left.memory) * this.gate
        b = (r - this.right.memory) * this.gate
        break
      }
      case 'riser':
      case 'liftOff': {
        const lift = this.name === 'liftOff'
        const f = 110 * 16 ** this.progress
        this.angle = (this.angle + (tau * f) / sampleRate) % tau
        this.partial = (this.partial + (tau * f * 1.008) / sampleRate) % tau
        this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0
        const white = this.seed / 2147483648 - 1
        this.air += (1 - Math.exp((-tau * 3 * f) / sampleRate)) * (white - this.air)
        const wash = this.air * (lift ? 0.18 : 0.06)
        const amplitude = lift ? 0.046 : 0.11
        const side = Math.sin(this.phase / 4)
        a = l + wash + amplitude * (1 + side * 0.3) * Math.sin(this.angle)
        b = r + wash + amplitude * (1 - side * 0.3) * Math.sin(this.partial)
        break
      }
      case 'alarmGate':
      case 'inharmonic': {
        const gate = this.name === 'alarmGate'
        const freq = gate ? 530 + 80 * Math.sin(this.phase) : 335 + 140 * this.progress
        this.angle = (this.angle + (tau * freq) / sampleRate) % tau
        this.partial = (this.partial + (tau * freq * (gate ? 2 : Math.SQRT2)) / sampleRate) % tau
        this.gate += gateSlew * ((!gate || Math.sin(2 * this.phase) > 0 ? 1 : 0) - this.gate)
        const alarm = 0.085 * Math.sin(this.angle) + 0.035 * Math.sin(this.partial)
        a = l + alarm * this.gate
        b = r + alarm * this.gate
        break
      }
      case 'alarm': {
        const hz = 460 + 135 * (1 + Math.sin(this.phase / 2))
        this.angle = (this.angle + (tau * hz) / sampleRate) % tau
        const signal = 0.12 * Math.sin(this.angle) + 0.027 * Math.sin(3 * this.angle)
        a = l + signal
        b = r + signal
        break
      }
      case 'imager':
      case 'widener': {
        const mid = (l + r) * 0.5,
          side = this.name === 'widener' ? (l - r) * 0.85 : 0
        a = mid + side
        b = mid - side
        break
      }
      case 'compressor': {
        const peak = Math.max(Math.abs(l), Math.abs(r))
        this.envelope += (peak > this.envelope ? attack : release) * (peak - this.envelope)
        const gain = this.envelope > 0.1585 ? (0.1585 / this.envelope) ** 0.75 : 1
        a = l * gain
        b = r * gain
        break
      }
      default:
        a = this.left.process(this.name, l, this.phase, 0, k, this.periodBeats)
        b = this.right.process(this.name, r, this.phase, 1, k, this.periodBeats)
    }
    // Recombine by adding just the processed difference to the untouched input.
    this.l = dryL + k * (a - l)
    this.r = dryR + k * (b - r)
  }
}
class StudioInserts extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'active', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'timelineOrigin', defaultValue: 0, automationRate: 'k-rate' }
    ]
  }
  constructor({ processorOptions: { windows, effects, tail } }) {
    super()
    this.inserts = effects.map((effect) =>
      tail ? new BeatDelay(effect, windows, tail) : new Insert(effect, windows)
    )
    this.closed = false
    this.port.onmessage = ({ data }) => {
      if (data === 'close') this.closed = true
      else
        for (const insert of this.inserts)
          if (insert.name === data?.effect) {
            insert.override = data.value
            insert.periodOverride = data.period
            insert.bandOverride = data.bands
            if (data.bands && data.bands !== 7 && !insert.splitL) {
              insert.splitL = new SplitBands()
              insert.splitR = new SplitBands()
            }
            insert.widthOverride = data.gateWidth
            insert.pitchOverride = data.pitch
            insert.feedbackOverride = data.feedbackScale
          }
    }
  }
  process(inputs, outputs, { active, timelineOrigin }) {
    if (this.closed) return false
    if (active.length === 1 && !active[0]) return true
    const [left, right = left] = inputs[0]
    const [outL, outR] = outputs[0]
    const origin = currentTime + timelineOrigin[0]
    for (let i = 0; i < outL.length; i++) {
      if (!active[active.length === 1 ? 0 : i]) continue
      const sec = origin + i / sampleRate
      let l = left?.[i] ?? 0,
        r = right?.[i] ?? 0
      for (let j = 0; j < this.inserts.length; j++) {
        const insert = this.inserts[j]
        insert.step(l, r, sec)
        l = insert.l
        r = insert.r
      }
      outL[i] = l
      outR[i] = r
    }
    return true
  }
}
registerProcessor('mixtape-studio-inserts', StudioInserts)

// Send only. Each lane reads the same dry input, so a tail can ring
// past the block boundary without being gated or fed into another delay.
class BeatDelay extends Automation {
  constructor(name, windows, tail) {
    super(name, windows)
    this.tail = tail
    this.until = -Infinity
    this.left = new DelayLine(3)
    this.right = new DelayLine(3)
    this.damping = coefficient(
      1 /
        (tau *
          (name === 'mixerEcho'
            ? 3650
            : name === 'dubEcho'
              ? 2150
              : name === 'echoFilter'
                ? 850
                : 7800))
    )
    this.cut = coefficient(
      1 / (tau * (name === 'echoFilter' ? 440 : name === 'mixerEcho' ? 110 : 65))
    )
    this.loL = this.loR = this.dcL = this.dcR = 0
    this.speed = coefficient(0.04)
    this.period = 0
    this.cycle = 0
    this.l = this.r = 0
  }
  step(l, r, sec) {
    const input = this.target(sec)
    if (this.bands !== 7) {
      l = this.splitL.routed(l, this.bands)
      r = this.splitR.routed(r, this.bands)
    }
    if (input > 0) this.until = sec + this.tail
    if (sec >= this.until) {
      if (this.period) {
        this.left.line.fill(0)
        this.right.line.fill(0)
        this.loL = this.loR = this.dcL = this.dcR = this.amount = this.period = 0
      }
      this.l = this.r = 0
      return
    }
    this.amount += mixSlew * (input - this.amount)
    const name = this.name
    const base = Math.min(1.4, Math.max(0.02, this.beatSeconds * this.delay.beats))
    this.period = this.period ? this.period + this.speed * (base - this.period) : base
    const d = this.period
    const reverse = name === 'revDelay'
    const helix = name === 'helix'
    const spiral = name === 'spiral' || helix
    let a, b
    if (reverse || spiral) {
      // Overlap two grains a half-cycle apart; fade to zero at each wrap.
      const u = this.cycle,
        v = (u + 0.5) % 1
      const blend = 0.5 - 0.5 * Math.cos(tau * u)
      const x = d * (reverse ? 0.12 + 1.76 * u : 1.25 - 0.5 * u)
      const y = d * (reverse ? 0.12 + 1.76 * v : 1.25 - 0.5 * v)
      a = blend * this.left.read(x) + (1 - blend) * this.left.read(y)
      b = blend * this.right.read(x) + (1 - blend) * this.right.read(y)
      const speed = helix ? 2 * (2 ** ((2 + 2 * Math.floor(5 * this.progress)) / 12) - 1) : 1
      this.cycle = (u + (reverse ? 2 / 1.76 : speed) / (d * sampleRate)) % 1
    } else {
      a = this.left.read(d)
      b = this.right.read(d)
      if (name === 'creativeDelay') {
        a = 0.5 * a + 0.32 * this.right.read(0.75 * d) + 0.18 * this.left.read(1.5 * d)
        b = 0.5 * b + 0.32 * this.left.read(1.25 * d) + 0.18 * this.right.read(1.75 * d)
      }
    }
    this.loL += this.damping * (a - this.loL)
    this.loR += this.damping * (b - this.loR)
    this.dcL += this.cut * (this.loL - this.dcL)
    this.dcR += this.cut * (this.loR - this.dcR)
    a = this.loL - this.dcL
    b = this.loR - this.dcR
    const dub = name === 'dubEcho'
    const ping = name === 'pingPong'
    const k = this.amount
    const feedback = this.delay.feedback * (this.feedbackOverride ?? this.feedbackScale)
    if (ping) {
      this.left.write((l + r) * k * 0.5 + b * feedback)
      this.right.write(a * feedback)
    } else if (name === 'mixerEcho') {
      // Leave the first repeat in place, gently diffuse the stereo image on later taps.
      this.left.write(Math.tanh(l * k + (0.88 * a + 0.12 * b) * feedback))
      this.right.write(Math.tanh(r * k + (0.88 * b + 0.12 * a) * feedback))
    } else if (dub) {
      this.left.write(Math.tanh(l * k + a * feedback))
      this.right.write(Math.tanh(r * k + b * feedback))
    } else {
      this.left.write(l * k + feedback * a)
      this.right.write(r * k + feedback * b)
    }
    const gain = (ping ? 0.85 : 0.62) * Math.min(1, (this.until - sec) * 8)
    this.l = gain * a
    this.r = gain * b
  }
}
class StudioDelays extends StudioInserts {
  process(inputs, outputs, { active, timelineOrigin }) {
    if (this.closed) return false
    if (active.length === 1 && !active[0]) return true
    const [left, right = left] = inputs[0]
    const [outL, outR] = outputs[0]
    const origin = currentTime + timelineOrigin[0]
    for (let i = 0; i < outL.length; i++) {
      if (!active[active.length === 1 ? 0 : i]) continue
      const sec = origin + i / sampleRate
      for (let j = 0; j < this.inserts.length; j++) {
        const delay = this.inserts[j]
        delay.step(left?.[i] ?? 0, right?.[i] ?? 0, sec)
        outL[i] += delay.l
        outR[i] += delay.r
      }
    }
    return true
  }
}
registerProcessor('mixtape-studio-delays', StudioDelays)
