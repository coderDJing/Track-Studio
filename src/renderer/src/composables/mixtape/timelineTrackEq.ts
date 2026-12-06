export function createTrackEq(
  ctx: BaseAudioContext,
  output: AudioNode,
  gainDb: (band: 'low' | 'mid' | 'high') => number
) {
  const eqLow = ctx.createBiquadFilter()
  eqLow.type = 'lowshelf'
  eqLow.frequency.value = 220
  const eqMid = ctx.createBiquadFilter()
  eqMid.type = 'peaking'
  eqMid.frequency.value = 1000
  eqMid.Q.value = 0.9
  const eqHigh = ctx.createBiquadFilter()
  eqHigh.type = 'highshelf'
  eqHigh.frequency.value = 3200
  eqLow.gain.value = gainDb('low')
  eqMid.gain.value = gainDb('mid')
  eqHigh.gain.value = gainDb('high')
  eqLow.connect(eqMid)
  eqMid.connect(eqHigh)
  eqHigh.connect(output)
  return { eqLow, eqMid, eqHigh }
}
