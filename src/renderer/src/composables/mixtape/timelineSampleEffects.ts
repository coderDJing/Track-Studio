import {
  visibleSampleEffect,
  type SampleEffectPoint,
  type SampleEffects
} from '@shared/mixtapeSampleEffect'
import type { StudioFxWindow } from './studioTransitionFxPlan'
import { attachFxMonitor } from './studioFxMonitor'
import { masterClock } from './timelineBeatNavigation'
import { mixtapeGlobalTempoEnvelope } from './mixtapeGlobalTempoState'
import type { TransportEntry } from './timelineTransportAudioData'

const moduleByContext = new WeakMap<BaseAudioContext, Promise<void>>()
const SAMPLE_EFFECT_MODULE = new URL('../../workers/mixtapeSampleFx.worklet.js', import.meta.url)
export const REVERB_TAIL_SEC = 5.5

export function ensureSampleEffectsModule(context: BaseAudioContext) {
  let pending = moduleByContext.get(context)
  if (!pending) {
    pending = context.audioWorklet.addModule(SAMPLE_EFFECT_MODULE.href).catch((error: unknown) => {
      moduleByContext.delete(context)
      throw error
    })
    moduleByContext.set(context, pending)
  }
  return pending
}

function echoDelayAt(clock: ReturnType<typeof masterClock>, sec: number, bpm: number) {
  const length = clock ? sec - clock.timeAt(clock.beatAt(sec) - 0.5) : 30 / (bpm > 0 ? bpm : 120)
  return Math.min(4, Math.max(0.001, length))
}

function lastSendTime(points: SampleEffectPoint[], start: number, end: number) {
  const visible = visibleSampleEffect(points, start, end)
  for (let i = visible.length - 1; i > 0; i--) {
    if (visible[i].amount > 0 || visible[i - 1].amount > 0) return visible[i].sec
  }
  return undefined
}

export function sampleEffectsTailSec(
  effects: SampleEffects | undefined,
  sourceStart: number,
  duration: number,
  timelineStart: number,
  bpm: number
) {
  if (!effects || duration <= 0) return 0
  const end = sourceStart + duration
  const echoEnd = effects.echo && lastSendTime(effects.echo, sourceStart, end)
  const reverbEnd = effects.reverb && lastSendTime(effects.reverb, sourceStart, end)
  // With the echo send closed the upstream feedback is 0.3. Eight delays reach −83.7 dB.
  const echoTail =
    echoEnd === undefined
      ? 0
      : echoEnd - end + 8 * echoDelayAt(masterClock(), timelineStart + duration, bpm) + 0.05
  return Math.max(0, echoTail, reverbEnd === undefined ? 0 : reverbEnd - end + REVERB_TAIL_SEC)
}

export function entryAudibleEndSec(
  entry: Pick<TransportEntry, 'startSec' | 'duration' | 'effectTailSec'>
) {
  return entry.startSec + entry.duration + (entry.effectTailSec ?? 0)
}

export function sampleEffectPrerollStart(entry: TransportEntry, start: number) {
  if (!entry.sampleEffects || entry.startSec >= start || entryAudibleEndSec(entry) <= start)
    return start
  const clock = masterClock()
  const echoHistory = entry.sampleEffects.echo?.length
    ? 32 *
      Math.max(
        echoDelayAt(clock, start, entry.bpm),
        echoDelayAt(clock, entry.startSec + entry.duration, entry.bpm)
      )
    : 0
  const reverbHistory = entry.sampleEffects.reverb?.length ? REVERB_TAIL_SEC : 0
  return Math.max(entry.startSec, start - Math.max(echoHistory, reverbHistory))
}

export function trimRenderedPreroll(audio: AudioBuffer, precedingSec: number) {
  const precedingFrames = Math.round(precedingSec * audio.sampleRate)
  if (precedingFrames <= 0) return audio
  const cropped = new AudioBuffer({
    numberOfChannels: audio.numberOfChannels,
    sampleRate: audio.sampleRate,
    length: Math.max(1, audio.length - precedingFrames)
  })
  for (let channel = 0; channel < audio.numberOfChannels; channel++) {
    cropped.copyToChannel(audio.getChannelData(channel).subarray(precedingFrames), channel)
  }
  return cropped
}

export function connectSampleEffects(
  entry: TransportEntry,
  source: AudioNode,
  destination: AudioNode,
  monitor = false,
  room?: (typeof import('@shared/mixtapeStudioTransitionFx').studioAmbience)[number],
  windows?: StudioFxWindow[]
) {
  const { sampleEffects } = entry
  if (!sampleEffects) return undefined
  const node = new AudioWorkletNode(source.context, 'mixtape-sample-fx', {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    processorOptions: {
      room,
      routeBands: windows?.some((w) => w.bands?.echo || w.bands?.[room ?? 'reverb']),
      echo: !!sampleEffects.echo?.length,
      reverb: !!sampleEffects.reverb?.length
    }
  })
  const detach = monitor ? attachFxMonitor(entry.trackId, node, windows) : undefined
  source.connect(node).connect(destination)
  let connected = true
  return {
    schedule(when: number, offset: number) {
      const local = entry.localStartSec + offset
      const end = entry.localStartSec + entry.duration
      const dryEnd = when + end - local
      const active = node.parameters.get('active')!
      active.setValueAtTime(1, when)
      active.setValueAtTime(0, dryEnd + (entry.effectTailSec ?? 0))
      const scheduleSend = (name: 'echo' | 'reverb', points?: SampleEffectPoint[]) => {
        if (!points?.length || local >= end) return
        const send = node.parameters.get(name + 'Send')!
        const [first, ...rest] = visibleSampleEffect(points, local, end)
        send.setValueAtTime(first.amount, when)
        for (const point of rest) {
          const at = when + point.sec - local
          send.linearRampToValueAtTime(
            point.amount,
            Math.max(when, Math.min(at, dryEnd - 1 / source.context.sampleRate))
          )
        }
        send.setValueAtTime(0, dryEnd)
      }
      function scheduleBands(name: 'echo' | 'reverb') {
        if (!windows || !sampleEffects?.[name]) return
        const key = name === 'echo' ? 'echo' : (room ?? 'reverb')
        const spans = windows.filter((w) => w.lanes[key]).reverse()
        if (!spans.some((w) => w.bands?.[key])) return
        const param = node.parameters.get(name + 'Bands')!
        const start = entry.startSec + offset
        const edges = new Set([
          start,
          ...spans.flatMap((w) => [w.start, w.end]).filter((t) => t > start)
        ])
        for (const sec of [...edges].sort((a, b) => a - b)) {
          const span = spans.find((w) => w.start <= sec && sec < w.end)
          param.setValueAtTime(span?.bands?.[key] ?? 7, Math.max(when, when + sec - start))
        }
      }
      scheduleBands('echo')
      scheduleBands('reverb')
      scheduleSend('echo', sampleEffects.echo)
      scheduleSend('reverb', sampleEffects.reverb)
      if (sampleEffects.echo?.length && local < end) {
        const delay = node.parameters.get('echoDelay')!
        const clock = masterClock()
        const start = entry.startSec + offset
        const finish = entry.startSec + entry.duration
        delay.setValueAtTime(echoDelayAt(clock, start, entry.bpm), when)
        const times = new Set<number>([finish])
        const points = mixtapeGlobalTempoEnvelope.value
        const step = Math.max(0.2, (finish - start) / 2048)
        for (let i = 1; i < points.length; i++) {
          const previous = points[i - 1]
          const point = points[i]
          if (previous.bpm === point.bpm || point.sec <= start || previous.sec >= finish) continue
          const left = Math.max(start, previous.sec)
          const right = Math.min(finish, point.sec + echoDelayAt(clock, point.sec, entry.bpm))
          for (let time = left; time < right; time += step) if (time > start) times.add(time)
          times.add(right)
        }
        for (const time of [...times].sort((a, b) => a - b)) {
          delay.linearRampToValueAtTime(echoDelayAt(clock, time, entry.bpm), when + time - start)
        }
      }
    },
    disconnect() {
      if (!connected) return
      connected = false
      detach?.()
      node.disconnect()
      node.port.postMessage('close')
      node.port.close()
    }
  }
}
