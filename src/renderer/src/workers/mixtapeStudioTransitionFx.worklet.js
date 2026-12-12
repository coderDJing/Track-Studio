// DSP adapted from ClubCraft crates/engine/src/fx.rs and dsp.rs at 9afec47.
// Copyright (c) 2026 The ClubCraft contributors. MIT license, see THIRD_PARTY_NOTICES.md.

const smoothing = (sec) => 1 - Math.exp(-1 / (sec * sampleRate))
const clamp = (value, min, max) => Math.max(min, Math.min(max, value))

function sampleLane(points, sec, neutral) {
  if (!points || sec < points[0].sec) return neutral
  for (let i = 1; i < points.length; i++) {
    const next = points[i]
    if (sec >= next.sec) continue
    const last = points[i - 1]
    return last.amount + ((next.amount - last.amount) * (sec - last.sec)) / (next.sec - last.sec)
  }
  return points.at(-1).amount
}

class StateVariableFilter {
  constructor() {
    this.ic1 = new Float64Array(2)
    this.ic2 = new Float64Array(2)
    this.set(300, 0.707)
  }

  set(cutoff, q) {
    const g = Math.tan((Math.PI * clamp(cutoff, 10, sampleRate * 0.45)) / sampleRate)
    this.k = 1 / Math.max(0.3, q)
    this.a1 = 1 / (1 + g * (g + this.k))
    this.a2 = g * this.a1
    this.a3 = g * this.a2
  }

  process(channel, input, mode) {
    const v3 = input - this.ic2[channel]
    const v1 = this.a1 * this.ic1[channel] + this.a2 * v3
    const v2 = this.ic2[channel] + this.a2 * this.ic1[channel] + this.a3 * v3
    this.ic1[channel] = 2 * v1 - this.ic1[channel]
    this.ic2[channel] = 2 * v2 - this.ic2[channel]
    return mode === 'highpass' ? input - this.k * v1 - v2 : mode === 'lowpass' ? v2 : v1
  }
}

class DjFilter {
  constructor() {
    this.knob = 0.5
    this.q = 1.067
    this.smooth = smoothing(0.03)
    this.first = new StateVariableFilter()
    this.second = new StateVariableFilter()
    this.wet = 0
    this.counter = 0
  }

  step(target, q) {
    this.q += (q - this.q) * this.smooth
    this.knob += (target - this.knob) * this.smooth
    if (this.counter === 0) {
      const d = this.knob - 0.5
      this.wet = clamp((Math.abs(d) - 0.01) / 0.05, 0, 1)
      this.mode = d >= 0 ? 'highpass' : 'lowpass'
      const cutoff =
        d >= 0 ? 20 * 500 ** clamp(d / 0.5, 0, 1) : 20000 * 0.004 ** clamp(-d / 0.5, 0, 1)
      this.first.set(cutoff, this.q)
      this.second.set(cutoff, 0.707)
      this.counter = 16
    }
    this.counter--
  }

  process(channel, input) {
    if (this.wet === 0) return input
    const first = this.first.process(channel, input, this.mode)
    return input + (this.second.process(channel, first, this.mode) - input) * this.wet
  }
}

class VinylBrake {
  constructor() {
    this.tape = [
      new Float32Array(Math.floor(sampleRate * 4) + 4),
      new Float32Array(Math.floor(sampleRate * 4) + 4)
    ]
    this.capacity = this.tape[0].length
    this.write = 0
    this.lag = 0
    this.amount = 0
    this.level = 1
    this.smooth = smoothing(0.01)
  }

  step(target, left, right) {
    this.tape[0][this.write] = left
    this.tape[1][this.write] = right
    this.amount += (target - this.amount) * this.smooth
    if (1 - this.amount < 1e-5) this.amount = 1
    this.lag = Math.min(this.capacity - 4, this.lag + this.amount)
    this.read = (this.write + this.capacity - this.lag) % this.capacity
    this.write = (this.write + 1) % this.capacity
    this.level = Math.sqrt(1 - this.amount)
  }

  process(channel) {
    const tape = this.tape[channel]
    const a = Math.floor(this.read)
    return (tape[a] + (tape[(a + 1) % this.capacity] - tape[a]) * (this.read - a)) * this.level
  }
}

class NoiseSweep {
  constructor() {
    this.rng = 0x9e3779b9
    this.amount = 0
    this.counter = 0
    this.gain = 0
    this.smooth = smoothing(0.01)
    this.filter = new StateVariableFilter()
  }

  step(target) {
    this.amount += (target - this.amount) * this.smooth
    if (this.amount < 1e-5) this.amount = 0
    if (this.counter === 0) {
      const cutoff = Math.min(300 * 2 ** (5.5 * this.amount), sampleRate * 0.45)
      this.filter.set(cutoff, 1.2)
      const share = clamp(cutoff / 1.2 / (sampleRate * 0.5), 0.001, 1)
      this.gain = (0.12 * this.amount) / (0.577 * Math.sqrt(share))
      this.counter = 16
    }
    this.counter--
  }

  process(channel) {
    if (this.amount === 0) return 0
    let x = this.rng
    x ^= x << 13
    x ^= x >>> 17
    x ^= x << 5
    this.rng = x >>> 0
    const input = (this.rng / 0xffffffff) * 2 - 1
    return this.filter.process(channel, input, 'bandpass') * this.gain
  }
}

class BandRoute {
  constructor(windows, name) {
    this.spans = windows.filter((w) => w.lanes[name])
    this.name = name
    this.low = new Float64Array(2)
    this.top = new Float64Array(2)
    this.lo = smoothing(1 / (2 * Math.PI * 175))
    this.hi = smoothing(1 / (2 * Math.PI * 3000))
    this.mask = 7
  }
  select(sec) {
    if (this.previewMask !== undefined) {
      this.mask = this.previewMask
      return
    }
    this.mask = 7
    for (let i = this.spans.length - 1; i >= 0; i--) {
      const w = this.spans[i]
      if (sec >= w.start && (!w.bounded || sec < w.end)) {
        this.mask = w.bands?.[this.name] ?? 7
        return
      }
    }
  }
  pass(x, ch) {
    this.low[ch] += this.lo * (x - this.low[ch])
    this.top[ch] += this.hi * (x - this.top[ch])
    const a = this.low[ch],
      b = this.top[ch],
      m = this.mask
    return m === 7 ? x : (m & 1 ? a : 0) + (m & 2 ? b - a : 0) + (m & 4 ? x - b : 0)
  }
}

class MixtapeStudioTransitionFx extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'active', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'timelineOrigin', defaultValue: 0, automationRate: 'k-rate' }
    ]
  }

  constructor({ processorOptions: { windows, stage } }) {
    super()
    const bands = (name) =>
      windows.some((w) => w.bands?.[name]) ? new BandRoute(windows, name) : null
    this.filterRoute = stage === 'filter' ? bands('filter') : null
    this.brakeRoute = stage === 'pre' ? bands('brake') : null
    this.pumpRoute = stage === 'pre' ? bands('pump') : null
    this.stage = stage
    this.windows = windows
    this.closed = false
    this.pump = 1
    this.attack = smoothing(0.002)
    this.brake =
      stage === 'pre' && windows.some(({ lanes }) => lanes.brake) ? new VinylBrake() : null
    this.filter = stage === 'filter' ? new DjFilter() : null
    this.noise = stage === 'noise' ? new NoiseSweep() : null
    this.preview = Object.create(null)
    this.port.onmessage = ({ data }) => {
      if (data === 'close') this.closed = true
      else if (data?.effect) {
        this.preview[data.effect] = data
        const name = data.effect
        if (
          (stage === 'filter' && name === 'filter') ||
          (stage === 'pre' && (name === 'pump' || name === 'brake'))
        ) {
          const key = name + 'Route'
          if (data.bands && data.bands !== 7) this[key] ??= new BandRoute(windows, name)
          if (this[key]) this[key].previewMask = data.bands
        }
      }
    }
  }

  value(effect, sec, neutral = 0, hold = false) {
    if (this.preview[effect]?.value !== undefined) return this.preview[effect].value
    for (let i = this.windows.length - 1; i >= 0; i--) {
      const { start, end, lanes, bounded } = this.windows[i]
      if (sec >= start && ((hold && !bounded) || sec < end) && lanes[effect])
        return sampleLane(lanes[effect], sec, neutral)
    }
    return neutral
  }

  pumpTarget(sec) {
    for (let i = this.windows.length - 1; i >= 0; i--) {
      const { start, end, lanes, beats } = this.windows[i]
      if (sec < start || sec >= end || !lanes.pump) continue
      for (let beat = 1; beat < beats.length; beat++) {
        if (sec >= beats[beat]) continue
        const phase = (sec - beats[beat - 1]) / (beats[beat] - beats[beat - 1])
        return (
          1 -
          (this.preview.pump?.value ?? sampleLane(lanes.pump, sec, 0)) *
            Math.max(0, 1 - phase / 0.7)
        )
      }
    }
    return 1
  }

  process(inputs, outputs, { active, timelineOrigin }) {
    if (this.closed) return false
    if (!active[0] && active.length === 1) return true
    const [left, right = left] = inputs[0]
    const [outLeft, outRight] = outputs[0]
    const origin = currentTime + timelineOrigin[0]
    for (let i = 0; i < outLeft.length; i++) {
      if (!active[active.length === 1 ? 0 : i]) continue
      const sec = origin + i / sampleRate
      let l = left?.[i] ?? 0
      let r = right?.[i] ?? 0
      if (this.stage === 'pre') {
        if (this.brake) {
          const route = this.brakeRoute
          route?.select(sec)
          const a = route ? route.pass(l, 0) : l,
            b = route ? route.pass(r, 1) : r
          this.brake.step(this.value('brake', sec, 0, true), a, b)
          l = l - a + this.brake.process(0)
          r = r - b + this.brake.process(1)
        }
        this.pump += (this.pumpTarget(sec) - this.pump) * this.attack
        const route = this.pumpRoute
        if (route) {
          route.select(sec)
          l += (this.pump - 1) * route.pass(l, 0)
          r += (this.pump - 1) * route.pass(r, 1)
        } else {
          l *= this.pump
          r *= this.pump
        }
      } else if (this.filter) {
        this.filter.step(
          this.value('filter', sec, 0.5, true),
          this.preview.filter?.q ?? this.value('resonance', sec, 1.067, true)
        )
        const route = this.filterRoute
        route?.select(sec)
        const a = route ? route.pass(l, 0) : l,
          b = route ? route.pass(r, 1) : r
        l = l - a + this.filter.process(0, a)
        r = r - b + this.filter.process(1, b)
      } else if (this.noise) {
        this.noise.step(this.value('noise', sec))
        l += this.noise.process(0)
        r += this.noise.process(1)
      }
      outLeft[i] = l
      outRight[i] = r
    }
    return true
  }
}

registerProcessor('mixtape-studio-transition-fx', MixtapeStudioTransitionFx)
