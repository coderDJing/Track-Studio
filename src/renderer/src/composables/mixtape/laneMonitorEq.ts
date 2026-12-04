export const monitorBands = ['low', 'mid', 'high'] as const
export type MonitorBand = (typeof monitorBands)[number]
export type MonitorEq = Readonly<Record<MonitorBand, number>>
export const flatEq: MonitorEq = Object.freeze({ low: 0.5, mid: 0.5, high: 0.5 })

export function monitorBandGain(knob: number) {
  return knob <= 0.5 ? (2 * knob) ** 2 : 10 ** (((knob - 0.5) * 12) / 20)
}
export function monitorBandLabel(knob: number) {
  if (knob === 0) return '−∞ dB'
  const db = 20 * Math.log10(monitorBandGain(knob))
  return (db > 0 ? '+' : '') + Number(db.toFixed(1)) + ' dB'
}

// A fourth-order Linkwitz–Riley split at each crossover. Compensate the
// low branch for the second split so adjacent bands sum flat at unity.
function createIsolator(
  ctx: BaseAudioContext,
  input: GainNode,
  destination: GainNode,
  eq: MonitorEq
) {
  const nodes: AudioNode[] = []
  function filter(from: AudioNode, type: BiquadFilterType, hz: number) {
    const node = ctx.createBiquadFilter()
    node.type = type
    node.frequency.value = hz
    node.Q.value = type === 'allpass' ? Math.SQRT1_2 : 20 * Math.log10(Math.SQRT1_2)
    nodes.push(node)
    from.connect(node)
    return node
  }
  const branch = (from: AudioNode, type: 'lowpass' | 'highpass', hz: number) =>
    filter(filter(from, type, hz), type, hz)
  const upper = branch(input, 'highpass', 220)
  function band(from: AudioNode, knob: number) {
    const gain = ctx.createGain()
    gain.gain.value = monitorBandGain(knob)
    from.connect(gain)
    gain.connect(destination)
    nodes.push(gain)
    return gain.gain
  }
  const gains = {
    low: band(filter(branch(input, 'lowpass', 220), 'allpass', 2800), eq.low),
    mid: band(branch(upper, 'lowpass', 2800), eq.mid),
    high: band(branch(upper, 'highpass', 2800), eq.high)
  }
  return {
    gains,
    disconnect() {
      for (const node of nodes) node.disconnect()
    }
  }
}

export function createMonitorStrip(
  ctx: BaseAudioContext,
  master: AudioNode,
  eq: MonitorEq,
  active: boolean
) {
  const input = ctx.createGain(),
    dry = ctx.createGain(),
    wet = ctx.createGain()
  input.connect(dry)
  dry.connect(master)
  wet.connect(master)
  dry.gain.value = active ? 0 : 1
  wet.gain.value = active ? 1 : 0
  let bank = active ? createIsolator(ctx, input, wet, eq) : undefined
  let previous = eq,
    engaged = active
  function smooth(param: AudioParam, value: number) {
    param.cancelAndHoldAtTime(ctx.currentTime)
    param.setTargetAtTime(value, ctx.currentTime, 0.004)
  }
  return {
    input,
    update(next: MonitorEq, enable: boolean) {
      if (!bank && enable) bank = createIsolator(ctx, input, wet, next)
      if (bank)
        for (const band of monitorBands) {
          if (next[band] !== previous[band]) smooth(bank.gains[band], monitorBandGain(next[band]))
        }
      // All live lanes switch together to keep their crossover phase aligned.
      if (enable !== engaged) {
        smooth(dry.gain, enable ? 0 : 1)
        smooth(wet.gain, enable ? 1 : 0)
      }
      previous = next
      engaged = enable
    },
    disconnect() {
      input.disconnect()
      dry.disconnect()
      wet.disconnect()
      bank?.disconnect()
    }
  }
}
