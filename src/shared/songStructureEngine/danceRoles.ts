import { sumBands } from './dspKernels'

const normal = (v: number) => (Math.abs(v) < 2 ** -1022 ? 0 : v)

function relative(values: number[], divisor: number, width: number, preserveZero = false) {
  const end = values.length - (values.length % width)
  const inverse = normal(1 / divisor)
  return values.map((v, i) => {
    const level = normal(i < end ? v / divisor : v * inverse)
    return !preserveZero && !level ? 0.003 : level
  })
}

function chorusCandidates(tone: number[], bass: number[], roles: number[]) {
  const last = roles.length - 1
  const toneGain = roles.map(() => 0),
    bassGain = toneGain.slice()
  const color = relative(tone, Math.max(...tone) || 0.003, 8)
  const power = relative(bass, Math.max(...bass) || 0.003, 8)
  for (let i = 1; i <= last; i++) {
    tone[i - 1] ||= 0.003
    tone[i] ||= 0.003
    toneGain[i] = normal(tone[i] / tone[i - 1])
    bass[i - 1] ||= 0.003
    bassGain[i] = normal(bass[i] / bass[i - 1])
  }
  const mean = normal(sumBands(tone) / tone.length) || 0.003
  const prominence = tone.map((v, i) => {
    if (!i || i === last) return 0
    return power[i] < 0.84 || !v
      ? 1
      : normal(normal(v / tone[i - 1] + v / tone[i + 1]) * (v / mean))
  })
  const inner = prominence.slice(1, last)
  const shape = relative(inner, normal(sumBands(inner) / inner.length) || 0.003, 16, true)
  for (let i = 1; i < last; i++) {
    const r = bassGain[i],
      energy = power[i],
      color = tone[i]
    const chorus =
      roles[i - 1] === 40
        ? energy > 0.7 && toneGain[i] > 0.7 && toneGain[i] < 1.9
        : (r > 4 && energy > 0.8 && color > 0.3) ||
          (r > 2 && energy > 0.5 && color > 0.75) ||
          (r > 1.2 && energy > 0.65 && color > 0.45) ||
          (energy > 0.8 && shape[i - 1] > (r > 1.5 ? 1 : 1.25))
    if (chorus) roles[i] = 40
  }
  const peakTone = Math.max(0, ...tone.filter((_, i) => roles[i] === 40)) || 0.003
  const peakBass = Math.max(0, ...bass.filter((_, i) => roles[i] === 40)) || 0.003
  for (let i = 1; i < last; i++)
    if (
      roles[i] === 40 &&
      prominence[i] < 1.1 &&
      (tone[i] / peakTone < 0.48 || bass[i] / peakBass < 0.48)
    )
      roles[i] = 0
  for (let i = 1; i < last; i++)
    if (roles[i] === 40 && roles[i + 1] === 40 && toneGain[i + 1] > 1.4) roles[i] = 0
  if (!roles.includes(40)) {
    const ranked = [0, ...bassGain.slice(1, last)].sort((a, b) => b - a)
    let pos = 0,
      hits = 0
    for (let i = 1; i < last && hits < 4; i++) {
      if (ranked[pos] !== bassGain[i]) continue
      if (power[i] > 0.84) {
        roles[i] = 40
        hits++
      }
      pos++
    }
  }
  return { power, color, toneGain, bassGain }
}

export function danceRoles(starts: number[], tone: number[], bass: number[]) {
  const last = starts.length - 1
  const roles: number[] = starts.map((_, i) => (i === 0 ? 10 : i === last ? 60 : 0))
  if (last <= 1) return roles
  const { power, color, toneGain, bassGain } = chorusCandidates(
    tone.map(normal),
    bass.map(normal),
    roles
  )
  for (let i = 1; i < last; i++) if (!roles[i] && roles[i + 1] === 40) roles[i] = 30
  for (let i = 1; i < last; i++) if (!roles[i] && roles[i - 1] === 40) roles[i] = 50
  for (let i = 1; i < last; i++)
    if (!roles[i] && roles[i - 1] === 10 && color[i] < 0.5 && toneGain[i] < 1.1) roles[i] = 10
  for (let i = 1; i < last; i++)
    if (!roles[i]) {
      if (
        (toneGain[i] > 1 && roles[i + 1] !== 60) ||
        (starts[i + 1] - starts[i] < 32 && roles[i - 1] === 30 && roles[i + 1] === 30)
      )
        roles[i] = 30
    }
  for (let i = 1; i < last; i++)
    if (!roles[i] && (roles[i + 1] === 60 || toneGain[i] < 1)) roles[i] = 50
  if (!roles[last - 1]) roles[last - 1] = 50
  const choruses = roles.filter((v) => v === 40).length
  for (let i = 1; i < last; i++) {
    if (
      (!roles[i] || (roles[i] === 50 && roles[i - 1] === 30)) &&
      power[i] > 0.75 &&
      color[i] > 0.7
    )
      roles[i] = choruses < 4 ? 40 : roles[i + 1] === 50 || roles[i + 1] === 60 ? 50 : 30
    if (!roles[i])
      roles[i] =
        roles[i - 1] === 10 ? 30 : roles[i + 1] === 50 || roles[i + 1] === 60 ? 50 : roles[i - 1]
  }
  for (let i = 1; i < last; i++)
    if (roles[i] === 50 && roles[i + 1] !== 60 && power[i] > 0.9 && bassGain[i] > 0.9) roles[i] = 30
  return roles
}
