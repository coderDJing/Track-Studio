import {
  gateVstInput,
  vstWetCurve,
  nativeVstLanes,
  type VstTempo,
  type VstControl,
  type VstSlot,
  vstValue
} from '@shared/mixtapeVst'
import { vstCall, VstInsertError } from './studioVstAudio'

type MonitorSlot = VstSlot & { soloMuted?: boolean }

// Solo is monitor-only. Keep every processor running on the same clock, but
// pass the delayed dry signal for its peers, including automated wet lanes.
export function soloVstChain(chain: VstSlot[], id?: string): MonitorSlot[] {
  if (!id || !chain.some((s) => s.id === id && !s.bypass)) return chain
  return chain.map((s) => (s.id === id || s.bypass ? s : { ...s, soloMuted: true }))
}

/** Align dry samples with each processor's delayed output, including across packet boundaries. */
export function delayMix(latency: number) {
  const history = new Float32Array(latency * 2)
  let head = 0
  return (dry: Float32Array, wet: Float32Array, amount: number, gainAt?: (i: number) => number) => {
    if (!(wet instanceof Float32Array) || wet.length !== dry.length)
      throw Error('VST3 output length mismatch')
    let mix = amount
    for (let i = 0; i < wet.length; i++) {
      if (gainAt && !(i % 2)) mix = gainAt(i / 2 - latency)
      const sample = history.length ? history[head] : dry[i]
      if (history.length) {
        history[head++] = dry[i]
        if (head === history.length) head = 0
      }
      wet[i] = mix ? sample + mix * (wet[i] - sample) : sample
    }
  }
}

async function openProcessor(
  slot: VstSlot,
  rate: number,
  bpm: number,
  offset: number,
  tempo?: VstTempo
) {
  const { session, latency } = await vstCall<{ session: string; latency: number }>({
    action: 'start',
    uid: slot.uid,
    ...(slot.state ? { state: slot.state } : {}),
    rate,
    bpm,
    lanes: [],
    offset,
    ...(tempo ? { tempo } : {})
  })
  const blend = delayMix(latency)
  const rampFrames = Math.max(1, Math.round(rate * 0.005))
  let level: number | undefined
  return {
    latency,
    session,
    async render(data: Float32Array, current: MonitorSlot, secAt: (i: number) => number) {
      const at = secAt(0)
      const range = current.range
      const samples = range ? data.slice() : data
      if (range) gateVstInput(samples, range, secAt)
      const wetAt = vstWetCurve(current)
      const controls: VstControl[] = nativeVstLanes(current).map((l) => [
        l.id,
        vstValue(l.points, at)
      ])
      const wet = await vstCall<Float32Array>({ action: 'chunk', session, samples, controls })
      // Smooth solo switches across packet boundaries without changing written automation.
      const target = current.soloMuted ? 0 : rampFrames
      const start = level ?? target
      const step = Math.sign(target - start)
      if (step) {
        const frames = Math.abs(target - start)
        blend(data, wet, current.mix, (i) => {
          const gain = (start + step * Math.min(frames, i + latency + 1)) / rampFrames
          return gain * (wetAt?.(secAt(i)) ?? current.mix)
        })
        level = start + step * Math.min(frames, data.length / 2)
      } else {
        level = target
        blend(
          data,
          wet,
          target ? current.mix : 0,
          target && wetAt ? (i) => wetAt(secAt(i)) : undefined
        )
      }
      return wet
    }
  }
}

export async function openVstStream(
  slots: VstSlot[],
  rate: number,
  bpm: number,
  clock?: { offset: number; tempo: VstTempo }
) {
  const processors: Awaited<ReturnType<typeof openProcessor>>[] = []
  let latency = 0
  let closed = false
  let keepAlive: ReturnType<typeof setInterval> | undefined
  function close() {
    if (closed) return
    closed = true
    clearInterval(keepAlive)
    for (const { session } of processors) {
      void vstCall({ action: 'close', session }).catch((e: unknown) =>
        console.error('VST3 stream cleanup failed', e)
      )
    }
  }
  for (const slot of slots) {
    try {
      const processor = await openProcessor(
        slot,
        rate,
        bpm,
        clock ? clock.offset - latency / rate : 0,
        clock?.tempo
      )
      processors.push(processor)
      latency += processor.latency
    } catch (e) {
      close()
      throw new VstInsertError(slot.name, e)
    }
  }
  // A source may be scheduled minutes before it starts playing.
  keepAlive = setInterval(() => {
    for (const { session } of processors)
      void vstCall({ action: 'touch', session }).catch((e: unknown) => {
        if (!closed) console.error('VST3 stream expired', e)
      })
  }, 20000)
  return {
    latency,
    close,
    async render(input: Float32Array, chain: VstSlot[], secAt: (frame: number) => number) {
      let data = input,
        delay = 0
      for (const [i, processor] of processors.entries()) {
        if (closed) throw Error('VST3 stream closed')
        data = await processor.render(data, chain[i], (i) => secAt(i - delay))
        delay += processor.latency
      }
      return data
    }
  }
}
