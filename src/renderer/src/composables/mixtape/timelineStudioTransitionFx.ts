import { scratchRouting, ensureScratchModule } from './studioScratchAudio'
import { STUDIO_DELAY_TAIL, type StudioFxWindow } from './studioTransitionFxPlan'
import {
  studioAmbience,
  studioFxGroups,
  studioInsertEffects
} from '@shared/mixtapeStudioTransitionFx'
import { ensureStudioDynamicsModule, needsStudioChannel } from './mixtapeStudioMasterAudio'
import type { TransportEntry } from './timelineTransportAudioData'
import { connectSampleEffects, ensureSampleEffectsModule } from './timelineSampleEffects'

import { studioFxLayers } from './studioFxLayers'
import { attachFxMonitor, previewTrackFx, monitorWindows } from './studioFxMonitor'

export function previewDeckFilter(id: string, value?: number, q?: number) {
  previewTrackFx(id, { effect: 'filter', value, q })
}
const isLive = (context: BaseAudioContext, entry: TransportEntry) =>
  (!!entry.channelControls || !!entry.sampleClip) && context instanceof AudioContext
const liveDeck = (context: BaseAudioContext, entry: TransportEntry) =>
  !!entry.channelControls && context instanceof AudioContext

const inserts = new WeakMap<BaseAudioContext, Promise<void>>()
const insertsUrl = new URL('../../workers/mixtapeStudioInserts.worklet.js', import.meta.url)
const modules = new WeakMap<BaseAudioContext, Promise<void>>()
const processor = new URL('../../workers/mixtapeStudioTransitionFx.worklet.js', import.meta.url)

export async function ensureTimelineEffectModules(
  context: BaseAudioContext,
  entry: TransportEntry,
  audition?: StudioFxWindow
) {
  if (needsStudioChannel(context, entry.channelControls)) await ensureStudioDynamicsModule(context)
  const windows = audition
    ? [audition]
    : monitorWindows(entry.trackId, entry.studioFx, isLive(context, entry))
  if (windows.some((w) => w.scratch)) await ensureScratchModule(context)
  if (
    [...studioInsertEffects, ...studioFxGroups.time].some((effect) =>
      windows.some((w) => w.lanes[effect])
    )
  ) {
    let pending = inserts.get(context)
    if (!pending) {
      pending = context.audioWorklet.addModule(insertsUrl.href).catch((error: unknown) => {
        inserts.delete(context)
        throw error
      })
      inserts.set(context, pending)
    }
    await pending
  }
  if (
    entry.sampleEffects ||
    windows.some(
      ({ lanes }) => lanes.echo || lanes.reverb || studioAmbience.some((key) => lanes[key])
    )
  ) {
    await ensureSampleEffectsModule(context)
  }
  if (
    !liveDeck(context, entry) &&
    !windows.some(({ lanes }) => lanes.brake || lanes.pump || lanes.filter || lanes.noise)
  )
    return
  let pending = modules.get(context)
  if (!pending) {
    pending = context.audioWorklet.addModule(processor.href).catch((error: unknown) => {
      modules.delete(context)
      throw error
    })
    modules.set(context, pending)
  }
  await pending
}

export function createStudioFxNodes(
  entry: TransportEntry,
  context: BaseAudioContext,
  audition?: StudioFxWindow
) {
  const live = isLive(context, entry)
  const windows = audition ? [audition] : monitorWindows(entry.trackId, entry.studioFx, live)
  if (!liveDeck(context, entry) && !windows.length) return
  const scratch = windows.some((w) => w.scratch)
    ? scratchRouting(entry, context, windows)
    : undefined
  const layers = studioFxLayers(windows)
  if (!layers.length) layers.push([])
  const stack = layers.map((group, index) => makeLayer(group, index))
  function makeLayer(windows: StudioFxWindow[], index: number) {
    function create(stage: 'pre' | 'filter' | 'noise') {
      return new AudioWorkletNode(context, 'mixtape-studio-transition-fx', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        processorOptions: { windows, stage }
      })
    }
    const pre = windows.some(({ lanes }) => lanes.brake || lanes.pump) ? create('pre') : undefined
    const filter =
      (index === 0 && !audition && liveDeck(context, entry)) ||
      windows.some(({ lanes }) => lanes.filter)
        ? create('filter')
        : undefined
    const noise = windows.some(({ lanes }) => lanes.noise) ? create('noise') : undefined
    const effects = studioInsertEffects.filter((effect) => windows.some((w) => w.lanes[effect]))
    const insert = effects.length
      ? new AudioWorkletNode(context, 'mixtape-studio-inserts', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [2],
          processorOptions: { windows, effects }
        })
      : undefined
    const delays = studioFxGroups.time.filter((key) => windows.some((w) => w.lanes[key]))
    const delay = delays.length
      ? new AudioWorkletNode(context, 'mixtape-studio-delays', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [2],
          processorOptions: { windows, effects: delays, tail: STUDIO_DELAY_TAIL }
        })
      : undefined
    const nodes = [pre, filter, insert, noise, delay].filter((node) => node !== undefined)
    const detach = live
      ? nodes.map((node) => attachFxMonitor(entry.trackId, node, windows, index === 0 && !audition))
      : []
    return { pre, filter, insert, noise, delay, detach }
  }
  const collect = (name: 'pre' | 'filter' | 'insert' | 'noise' | 'delay') =>
    stack.map((layer) => layer[name]).filter((n) => n !== undefined)
  const pre = collect('pre'),
    filter = collect('filter'),
    insert = collect('insert'),
    noise = collect('noise'),
    delay = collect('delay')
  const nodes = [...pre, ...filter, ...insert, ...noise, ...delay]
  const detach = stack.flatMap((layer) => layer.detach)
  return {
    scratch,
    pre,
    insert,
    delay,
    filter,
    noise,
    schedule(when: number, offset: number) {
      scratch?.schedule(when, offset)
      for (const node of nodes) {
        node.parameters.get('timelineOrigin')!.value = entry.startSec + offset - when
        const active = node.parameters.get('active')!
        active.setValueAtTime(1, when)
        active.setValueAtTime(
          0,
          when +
            Math.max(
              0,
              entry.duration - offset + (delay.includes(node) ? (entry.effectTailSec ?? 0) : 0)
            )
        )
      }
    },
    disconnect() {
      scratch?.disconnect()
      for (const stop of detach) stop?.()
      for (const node of nodes) {
        node.disconnect()
        node.port.postMessage('close')
        node.port.close()
      }
    }
  }
}

// A track block and a transition may send to the same bus simultaneously.
// Keep event times ordered and don't sum duplicate sends above unity.
export function mergeStudioSends(sends: { sec: number; amount: number }[][]) {
  const points = sends.flat().sort((a, b) => a.sec - b.sec)
  if (sends.length < 2 || sends.every((lane, i) => !i || lane[0].sec > sends[i - 1].at(-1)!.sec))
    return points
  const times = [...new Set(points.map((p) => p.sec))]
  const indices = sends.map(() => 0)
  return times.map((sec) => {
    let amount = 0
    for (const [i, lane] of sends.entries()) {
      if (sec < lane[0].sec || sec > lane.at(-1)!.sec) continue
      while (indices[i] + 1 < lane.length && lane[indices[i] + 1].sec <= sec) indices[i]++
      const left = lane[indices[i]],
        right = lane[indices[i] + 1]
      const value = right
        ? left.amount + ((right.amount - left.amount) * (sec - left.sec)) / (right.sec - left.sec)
        : left.amount
      amount = Math.max(amount, value)
    }
    return { sec, amount }
  })
}
export function connectStudioTransitionEcho(
  entry: TransportEntry,
  source: AudioNode,
  destination: AudioNode,
  audition?: StudioFxWindow
) {
  const trackStart = entry.startSec - entry.localStartSec
  const windows = audition
    ? [audition]
    : monitorWindows(entry.trackId, entry.studioFx, isLive(source.context, entry))
  function bus(name: 'echo' | 'reverb' | (typeof studioAmbience)[number]) {
    const sends = windows.flatMap(({ lanes }) => (lanes[name] ? [lanes[name]] : []))
    if (!sends?.length) return
    return mergeStudioSends(sends).map(({ sec, amount }) => ({ sec: sec - trackStart, amount }))
  }
  const echo = bus('echo'),
    reverb = bus('reverb')
  const sends: ReturnType<typeof connectSampleEffects>[] = []
  if (echo || reverb)
    sends.push(
      connectSampleEffects(
        { ...entry, sampleEffects: { echo, reverb } },
        source,
        destination,
        true,
        undefined,
        windows
      )
    )
  for (const room of studioAmbience) {
    const lane = bus(room)
    if (lane)
      sends.push(
        connectSampleEffects(
          { ...entry, sampleEffects: { reverb: lane } },
          source,
          destination,
          true,
          room,
          windows
        )
      )
  }
  if (!sends.length) return
  return {
    schedule(when: number, offset: number) {
      for (const node of sends) node?.schedule(when, offset)
    },
    disconnect() {
      for (const node of sends) node?.disconnect()
    }
  }
}

export function studioFxPrerollStart(entry: TransportEntry, start: number) {
  let from = start
  for (const window of entry.studioFx ?? []) {
    if (
      window.start >= start ||
      entry.startSec + entry.duration + (entry.effectTailSec ?? 0) <= start
    )
      continue
    const { echo, reverb, brake, noise, filter, pump } = window.lanes
    if (
      (window.lanes.reverser || window.lanes.slipRoll || window.lanes.spinback) &&
      window.end > start
    )
      from = Math.min(from, Math.max(entry.startSec, window.start - 1.5))
    if (
      echo ||
      reverb ||
      studioAmbience.some((key) => window.lanes[key]) ||
      brake ||
      (window.end + STUDIO_DELAY_TAIL > start &&
        studioFxGroups.time.some((key) => window.lanes[key])) ||
      (window.end > start &&
        (noise || filter || pump || studioInsertEffects.some((effect) => window.lanes[effect])))
    )
      from = Math.min(from, window.start)
  }
  return from
}
