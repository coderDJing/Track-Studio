import { computed, onScopeDispose, ref, watch } from 'vue'
import type { useMixtape } from '../useMixtape'
import type { ScratchSettings } from '@shared/mixtapeScratch'
import { ensureScratchModule, scratchSlice } from './studioScratchAudio'

export type ScratchTiming = {
  clock: { timeAt: (beat: number) => number; beatAt: (sec: number) => number }
  origin: number
  length: number
}

type PreviewOptions = {
  transport?: ReturnType<typeof useMixtape>
  timing: ScratchTiming
  trackId: string
  blocked: boolean
}

// A short pitched vowel with a breathy attack. Avoid decoding an asset or
// touching the transport when auditioning a pattern without a source track.
function demoSource(ctx: OfflineAudioContext) {
  const rate = ctx.sampleRate
  const buffer = ctx.createBuffer(1, rate * 2, rate)
  const data = buffer.getChannelData(0)
  let seed = 37
  for (let i = 0; i < data.length; i++) {
    const t = i / rate
    const phase = 2 * Math.PI * (155 * t + 1.6 * (1 - Math.exp(-18 * t)))
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    const noise = (seed / 4294967296 - 0.5) * 0.18 * Math.exp(-28 * t)
    const voice = 0.1 * Math.sin(phase) + 0.08 * Math.sin(phase * 4) + 0.046 * Math.sin(phase * 7)
    data[i] = (voice + noise) * Math.min(1, t * 400) * (0.5 + 0.5 * Math.exp(-6 * t))
  }
  return buffer
}
async function demo(settings: ScratchSettings, beats: number[], duration: number, rate: number) {
  const ctx = new OfflineAudioContext(2, Math.ceil(duration * rate), rate)
  await ensureScratchModule(ctx)
  const slice = scratchSlice(demoSource(ctx), settings, 0, 0.5, 0, 2)
  if (!slice) throw Error('Empty scratch source')
  const program = { ...slice, start: 0, end: duration, beats, levels: [{ sec: 0, amount: 1 }] }
  const node = new AudioWorkletNode(ctx, 'mixtape-scratch', {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    processorOptions: { programs: [program] }
  })
  node.parameters.get('active')!.value = 1
  node.connect(ctx.destination)
  try {
    return await ctx.startRendering()
  } finally {
    node.disconnect()
    node.port.close()
  }
}

export function useScratchPreview(
  props: PreviewOptions,
  settings: () => ScratchSettings,
  applied: () => boolean
) {
  const source = ref(true)
  const original = computed(() => applied() && source.value)
  const state = ref<'idle' | 'loading' | 'playing' | 'error'>('idle')
  const running = computed(() => state.value === 'loading' || state.value === 'playing')
  const position = ref<number>()
  const blocked = computed(
    () =>
      !props.transport ||
      props.blocked ||
      props.transport.transportPlaying.value ||
      props.transport.transportDecoding.value ||
      props.transport.outputRunning.value
  )
  let generation = 0
  let frame = 0
  let voice: AudioBufferSourceNode | undefined
  function stop() {
    generation++
    cancelAnimationFrame(frame)
    if (voice) {
      voice.onended = null
      voice.stop()
      voice.disconnect()
      voice = undefined
    }
    position.value = undefined
    state.value = 'idle'
  }
  async function play() {
    stop()
    const mix = props.transport
    if (!mix || blocked.value) return
    const id = generation
    const stale = () => generation !== id
    state.value = 'loading'
    try {
      const { clock, origin, length } = props.timing
      const current = settings()
      const count = current.pattern.split('.').length
      const span = Math.min(applied() ? length : Infinity, Math.ceil(4 / count) * count)
      const start = clock.timeAt(origin)
      const end = Math.min(clock.timeAt(origin + span), start + 30)
      if (!(end > start)) throw Error('Empty scratch range')
      const { context, output } = mix.transitionAudio.output()
      await context.resume()
      if (stale()) return
      const buffer = original.value
        ? await mix.transitionAudio.render({ start, end, trackIds: [props.trackId] }, stale)
        : await demo(
            current,
            Array.from({ length: Math.ceil(span) + 1 }, (_, i) => clock.timeAt(origin + i) - start),
            end - start,
            context.sampleRate
          )
      if (stale()) return
      const node = context.createBufferSource()
      node.buffer = buffer
      node.connect(output)
      node.onended = () => {
        if (!stale()) stop()
      }
      const at = context.currentTime
      node.start(at)
      voice = node
      state.value = 'playing'
      function tick() {
        if (stale()) return
        position.value =
          (Math.max(0, clock.beatAt(start + context.currentTime - at) - origin) % count) / count
        frame = requestAnimationFrame(tick)
      }
      tick()
    } catch {
      if (stale()) return
      stop()
      state.value = 'error'
    }
  }
  function switchSource() {
    source.value = !source.value
    if (running.value) void play()
  }
  watch(
    [
      blocked,
      () => props.trackId,
      () => props.timing.origin,
      () => props.timing.length,
      () => JSON.stringify(settings()),
      applied
    ],
    stop
  )
  function escape(event: KeyboardEvent) {
    if (event.key === 'Escape' && running.value) {
      event.preventDefault()
      event.stopPropagation()
      stop()
    }
  }
  window.addEventListener('keydown', escape, true)
  onScopeDispose(() => {
    stop()
    window.removeEventListener('keydown', escape, true)
  })
  return {
    sourceAudio: original,
    switchSource,
    state,
    running,
    position,
    blocked,
    toggle: () => (running.value ? stop() : play())
  }
}
