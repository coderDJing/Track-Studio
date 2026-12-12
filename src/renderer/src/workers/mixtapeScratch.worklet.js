// Audio source motion, independent of the transport's render quantum.
// Updating the head from absolute time also makes seeking deterministic.
function phaseAt(grid, sec) {
  let l = 0,
    r = grid.length - 1
  while (r - l > 1) {
    const mid = (l + r) >> 1
    if (grid[mid] <= sec) l = mid
    else r = mid
  }
  return l + (sec - grid[l]) / Math.max(0.000001, grid[l + 1] - grid[l])
}
function read(channel, frame) {
  const i = Math.floor(frame)
  const a = channel[i] ?? 0
  return a + ((channel[i + 1] ?? a) - a) * (frame - i)
}
class Scratch {
  constructor(program) {
    Object.assign(this, program)
    this.first = phaseAt(this.beats, this.start)
    this.index = 0
    this.levelIndex = 0
    this.beatIndex = 0
  }
  step(sec) {
    const grid = this.beats
    let i = this.beatIndex
    while (i < grid.length - 2 && grid[i + 1] <= sec) i++
    while (i > 0 && sec < grid[i]) i--
    this.beatIndex = i
    const span = Math.max(0.000001, grid[i + 1] - grid[i])
    const at = Math.max(0, i + (sec - grid[i]) / span - this.first) % this.length
    const moves = this.moves
    if (at < moves[this.index].at) this.index = 0
    while (this.index < moves.length - 1 && at >= moves[this.index].end) this.index++
    const m = moves[this.index]
    const t = Math.max(0, Math.min(1, (at - m.at) / (m.end - m.at)))
    const u = m.free ? t : t + this.easing * t * (1 - t) * (2 * t - 1)
    this.frame = this.base + this.frames * (m.from + (m.to - m.from) * u)
    const prev = moves[(this.index + moves.length - 1) % moves.length]
    const next = moves[(this.index + 1) % moves.length]
    // Ramp around fader cuts and needle resets. Contiguous strokes stay connected.
    const up = prev.silent || prev.to !== m.from ? Math.min(1, ((at - m.at) * span) / 0.002) : 1
    const down = next.silent || next.from !== m.to ? Math.min(1, ((m.end - at) * span) / 0.002) : 1
    this.gate = m.silent || m.from === m.to ? 0 : Math.max(0, Math.min(up, down))
    const lane = this.levels
    while (this.levelIndex + 1 < lane.length && lane[this.levelIndex + 1].sec <= sec)
      this.levelIndex++
    while (this.levelIndex > 0 && lane[this.levelIndex].sec > sec) this.levelIndex--
    const a = lane[this.levelIndex],
      b = lane[this.levelIndex + 1]
    const mix = b
      ? a.amount +
        (b.amount - a.amount) * Math.max(0, (sec - a.sec) / Math.max(0.000001, b.sec - a.sec))
      : a.amount
    this.wet = mix * Math.max(0, Math.min(1, (sec - this.start) / 0.003, (this.end - sec) / 0.003))
  }
}
class ScratchProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'timelineOrigin', automationRate: 'k-rate', defaultValue: 0 },
      { name: 'active', defaultValue: 0, minValue: 0, maxValue: 1 }
    ]
  }
  constructor({ processorOptions: { programs } }) {
    super()
    this.programs = programs.map((p) => new Scratch(p))
    this.closed = false
    this.port.onmessage = ({ data }) => {
      if (data === 'close') this.closed = true
    }
  }
  process(inputs, outputs, { active, timelineOrigin }) {
    if (this.closed) return false
    if (active.length === 1 && !active[0]) return true
    const [left, right = left] = inputs[0]
    const [l, r] = outputs[0]
    const origin = currentTime + timelineOrigin[0]
    for (let i = 0; i < l.length; i++) {
      l[i] = left?.[i] ?? 0
      r[i] = right?.[i] ?? 0
    }
    for (let j = 0; j < this.programs.length; j++) {
      const p = this.programs[j]
      if (origin >= p.end || origin + l.length / sampleRate <= p.start) continue
      const a = p.channels[0],
        b = p.channels[1] ?? a
      const start = Math.max(0, Math.ceil((p.start - origin) * sampleRate))
      const end = Math.min(l.length, Math.ceil((p.end - origin) * sampleRate))
      for (let i = start; i < end; i++) {
        if (!active[active.length === 1 ? 0 : i]) continue
        p.step(origin + i / sampleRate)
        l[i] += (read(a, p.frame) * p.gate - l[i]) * p.wet
        r[i] += (read(b, p.frame) * p.gate - r[i]) * p.wet
      }
    }
    return true
  }
}
registerProcessor('mixtape-scratch', ScratchProcessor)
