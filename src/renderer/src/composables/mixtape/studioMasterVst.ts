import { masterVstTempo } from './mixtapeGlobalTempoState'
import { openVstStream } from './studioVstStream'
import type { VstSlot } from '@shared/mixtapeVst'
import { studioMaster } from './mixtapeStudioMasterState'
import type { LiveRack } from './studioVstLive'

let monitor: LiveRack | undefined
let running = 0
export function monitorMaster(rack: LiveRack) {
  monitor?.active(-running)
  monitor = rack
  rack.active(running)
  return () => {
    if (monitor === rack) {
      rack.active(-running)
      monitor = undefined
    }
  }
}

// The summed bus can only be processed once the inputs have played. Worklet
// packets carry input-frame positions, independent of wall time and UI polling.
export async function createMasterInsert(
  destination: AudioNode,
  slots: VstSlot[],
  bpm: number,
  offset: number,
  fail: () => void
) {
  const context = destination.context
  const rate = context.sampleRate
  const packet = 1024
  const delay = packet * Math.ceil((rate * 0.105) / packet)
  const node = new AudioWorkletNode(context, 'mixtape-master-insert', {
    processorOptions: { packet, delay },
    outputChannelCount: [2],
    channelCount: 2,
    channelCountMode: 'explicit'
  })
  const stream = await openVstStream(slots, rate, bpm, {
    offset,
    tempo: masterVstTempo(bpm)
  }).catch((error: unknown) => {
    node.port.postMessage('close')
    node.port.close()
    throw error
  })
  let start = 0
  let closed = false
  let queue = Promise.resolve()
  let chain = slots
  running++
  monitor?.active(1)
  function dispose() {
    if (closed) return
    closed = true
    running--
    monitor?.active(-1)
    node.port.onmessage = null
    node.onprocessorerror = null
    node.port.postMessage('close')
    node.port.close()
    node.disconnect()
    stream.close()
  }
  function interrupted(e: unknown) {
    if (closed) return
    console.error('VST3 master interrupted', e)
    dispose()
    fail()
  }
  node.onprocessorerror = interrupted
  node.port.onmessage = ({ data }) => {
    if (data === 'late') return interrupted(Error('VST3 master underrun'))
    const { offset, samples } = data as { offset: number; samples: Float32Array }
    queue = queue
      .then(async () => {
        if (closed) return
        const current = (monitor?.read(false) ?? studioMaster.value?.vst ?? []).filter(
          (s) => !s.bypass
        )
        if (current.length === slots.length && current.every((s, i) => s.id === slots[i].id))
          chain = current
        const result = await stream.render(
          samples,
          chain,
          (frame) => start + (offset + frame) / rate
        )
        if (!closed) node.port.postMessage(result, [result.buffer as ArrayBuffer])
      })
      .catch(interrupted)
  }
  node.connect(destination)
  return {
    node,
    dispose,
    latency: (delay + stream.latency) / rate,
    schedule(when: number, sec: number) {
      start = sec
      node.port.postMessage(Math.round(when * rate))
    }
  }
}
