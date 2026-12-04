export async function gainMatchedPart(input: AudioBuffer, frames: number, rate: number) {
  const ctx = new OfflineAudioContext(2, frames, rate)
  const source = ctx.createBufferSource(),
    gain = ctx.createGain()
  source.buffer = input
  gain.gain.value = 0.7
  source.connect(gain).connect(ctx.destination)
  source.start()
  return ctx.startRendering()
}

export function sumMashupParts(vocal: AudioBuffer, backing: AudioBuffer) {
  const mixed = new AudioBuffer({
    numberOfChannels: 2,
    length: vocal.length,
    sampleRate: vocal.sampleRate
  })
  for (let ch = 0; ch < 2; ch++) {
    const out = mixed.getChannelData(ch),
      a = vocal.getChannelData(ch),
      b = backing.getChannelData(ch)
    for (let i = 0; i < out.length; i++) out[i] = a[i] + b[i]
  }
  return mixed
}

// Use the edited pair for the last bar, then play the incoming track with all stems.
export async function joinMashupContinuation(mix: AudioBuffer, lastBar: number, tail: AudioBuffer) {
  const prefix = mix.duration - lastBar
  const ctx = new OfflineAudioContext(
    2,
    Math.ceil((prefix + tail.duration) * mix.sampleRate),
    mix.sampleRate
  )
  for (const [buffer, when, offset] of [
    [mix, 0, lastBar],
    [tail, prefix, 0]
  ] as const) {
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.connect(ctx.destination)
    source.start(when, offset)
  }
  return ctx.startRendering()
}
