import { computed, onScopeDispose, ref, watch } from 'vue'
import {
  DEFAULT_INPUT_DUCK_DB,
  roundSampleSec,
  SAMPLE_MIN_LENGTH,
  STUDIO_INPUT_LANE
} from '@shared/mixtapeSampleClips'
import workletUrl from '../../workers/mixtapeStudioInput.worklet?worker&url'
import type { useMixtape } from '../useMixtape'
import type { useMixtapePageUi } from './useMixtapePageUi'
import { inputCountIns } from './timelineTransportClock'
import { masterClock } from './timelineBeatNavigation'
import { mixtapeGlobalTempoPhaseOffsetSec } from './mixtapeGlobalTempoState'

type Phase = 'idle' | 'opening' | 'count' | 'recording' | 'saving' | 'failed'
type Block = { left: Float32Array; right: Float32Array }
type Capture = {
  id: string
  project: string
  start: number
  context: AudioContext
  stream?: MediaStream
  node?: AudioWorkletNode
  gain?: GainNode
  clicks: OscillatorNode[]
  blocks: Block[]
  origin: number
  beat: number
  playing: boolean
  path?: string
}
const installed = new WeakSet<AudioContext>()

export function useStudioInputRecorder(
  mix: ReturnType<typeof useMixtape>,
  ui: ReturnType<typeof useMixtapePageUi>,
  notify: (message: string) => void
) {
  const phase = ref<Phase>('idle')
  const active = computed(() => phase.value !== 'idle')
  const device = ref('')
  const devices = ref<MediaDeviceInfo[]>([])
  const gainDb = ref(0)
  const noise = ref(true)
  const duckDb = ref(DEFAULT_INPUT_DUCK_DB)
  const peak = ref(0),
    elapsed = ref(0),
    count = ref(4)
  const startSec = ref(0)
  const levels: { sec: number; peak: number }[] = []
  let take: Capture | undefined
  let closing = false
  async function refreshDevices() {
    try {
      const inputs = await navigator.mediaDevices.enumerateDevices()
      devices.value = inputs.filter(
        (d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default'
      )
    } catch {
      devices.value = []
    }
  }
  const gainValue = () => 10 ** (gainDb.value / 20)
  watch(gainDb, () => {
    if (take?.gain) take.gain.gain.setTargetAtTime(gainValue(), take.context.currentTime, 0.005)
  })

  function release(c: Capture) {
    inputCountIns.delete(c.context)
    for (const click of c.clicks) click.stop()
    c.clicks = []
    c.stream?.getTracks().forEach((track) => track.stop())
    c.stream = undefined
    c.gain?.disconnect()
    c.gain = undefined
    if (c.node) {
      c.node.port.close()
      c.node.disconnect()
      c.node = undefined
    }
    peak.value = 0
    if (c.playing) {
      c.playing = false
      mix.handleTransportStop()
    }
  }
  function discard() {
    const c = take
    take = undefined
    phase.value = 'idle'
    if (c) release(c)
    closing = false
  }
  async function save() {
    const c = take
    if (!c || c.project !== mix.mixtapePlaylistId.value) return
    phase.value = 'saving'
    release(c)
    const frames = c.blocks.reduce((n, b) => n + b.left.length, 0)
    const rate = c.context.sampleRate
    const durationSec = frames / rate
    if (durationSec < SAMPLE_MIN_LENGTH) {
      discard()
      notify(mix.t('mixtape.studio.takeTooShort'))
      return
    }
    try {
      if (!c.path) {
        const channels = [new Float32Array(frames), new Float32Array(frames)]
        let i = 0
        for (const b of c.blocks) {
          channels[0].set(b.left, i)
          channels[1].set(b.right, i)
          i += b.left.length
        }
        const path: string = await window.electron.ipcRenderer.invoke('mixtape:store-mashup-part', {
          role: 'source',
          rate,
          channels
        })
        c.path = path
      }
      if (take !== c) return
      const label = mix.t('mixtape.studio.takeName', { time: new Date().toLocaleTimeString() })
      const saved = await ui.saveSampleClip({
        id: c.id,
        trackId: '',
        kind: 'full',
        externalSource: { filePath: c.path, durationSec, label },
        startSec: roundSampleSec(c.start),
        sourceStartSec: 0,
        sourceEndSec: roundSampleSec(durationSec),
        laneIndex: STUDIO_INPUT_LANE,
        gainDb: 0,
        duckDb: duckDb.value
      })
      if (take !== c) return
      if (saved) {
        const close = closing
        discard()
        mix.display.showInput.value = true
        if (close) window.close()
        return
      }
    } catch (error) {
      console.error('[mixtape] input recording save failed', error)
    }
    if (take === c) {
      phase.value = 'failed'
      closing = false
      notify(mix.t('mixtape.sampleSaveFailed'))
    }
  }

  function stop() {
    if (phase.value === 'opening' || phase.value === 'count') return discard()
    if (phase.value !== 'recording' || !take) return
    phase.value = 'saving'
    take.node?.port.postMessage('stop')
    if (take.playing) {
      take.playing = false
      mix.handleTransportStop()
    }
  }
  function countIn(c: Capture, start: number) {
    const clock = masterClock(mixtapeGlobalTempoPhaseOffsetSec.value)
    const beat = clock?.beatAt(start) ?? 0
    c.beat = clock ? clock.timeAt(beat + 1) - clock.timeAt(beat) : 0.5
    c.start = start
    const first = c.context.currentTime + 0.06
    c.origin = first + c.beat * 4
    startSec.value = start
    levels.length = 0
    mix.display.showInput.value = true
    phase.value = 'count'
    c.node?.port.postMessage(c.origin)
    const { output } = mix.transitionAudio.output()
    for (let i = 0; i < 4; i++) {
      const time = first + i * c.beat
      const osc = c.context.createOscillator(),
        gain = c.context.createGain()
      osc.frequency.value = i ? 960 : 1440
      gain.gain.setValueAtTime(0.16, time)
      gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.055)
      osc.connect(gain).connect(output)
      osc.onended = () => {
        osc.disconnect()
        gain.disconnect()
      }
      osc.start(time)
      osc.stop(time + 0.06)
      c.clicks.push(osc)
    }
    return c.origin
  }

  async function start() {
    if (active.value || mix.outputRunning.value || ui.sampleClipProps.value.busy) return
    ui.audition.close()
    mix.handleTransportStop()
    const { context } = mix.transitionAudio.output()
    const c: Capture = {
      id: crypto.randomUUID(),
      project: mix.mixtapePlaylistId.value,
      context,
      start: Math.max(0, mix.playheadSec.value),
      clicks: [],
      blocks: [],
      beat: 0,
      origin: Infinity,
      playing: false
    }
    take = c
    phase.value = 'opening'
    elapsed.value = 0
    count.value = 4
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          ...(device.value ? { deviceId: { exact: device.value } } : {}),
          noiseSuppression: noise.value,
          autoGainControl: false,
          echoCancellation: false
        }
      })
      if (take !== c) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      c.stream = stream
      void refreshDevices()
      for (const track of stream.getAudioTracks())
        track.onended = () => {
          if (take !== c) return
          stop()
          notify(mix.t('mixtape.studio.inputDisconnected'))
        }
      if (context.state === 'suspended') await context.resume()
      if (!installed.has(context)) {
        await context.audioWorklet.addModule(workletUrl)
        installed.add(context)
      }
      if (take !== c) return
      const node = (c.node = new AudioWorkletNode(context, 'mixtape-studio-input'))
      c.gain = context.createGain()
      c.gain.gain.value = gainValue()
      context
        .createMediaStreamSource(stream)
        .connect(c.gain)
        .connect(node)
        .connect(context.destination)
      node.onprocessorerror = () => {
        if (take !== c) return
        notify(mix.t('mixtape.studio.inputDisconnected'))
        void save()
      }
      node.port.onmessage = ({
        data
      }: {
        data: Block | { done: true } | { peak: number; time: number }
      }) => {
        if (take !== c) return
        if ('done' in data) void save()
        else if ('left' in data) c.blocks.push(data)
        else {
          peak.value = data.peak
          if (phase.value === 'count' || phase.value === 'recording') {
            elapsed.value = Math.max(0, data.time - c.origin)
            count.value = Math.min(4, Math.ceil((c.origin - data.time) / c.beat))
            if (data.time >= c.origin) {
              levels.push({ sec: elapsed.value, peak: data.peak })
              phase.value = 'recording'
            }
          }
        }
      }
      if (
        (mix.tracks.value.length || mix.sampleClips.clips.value.length) &&
        c.start < mix.timelineDurationSec.value - 0.05
      ) {
        inputCountIns.set(context, (start) => countIn(c, start))
        c.playing = true
        await mix.startTransportFrom(c.start)
        if (take === c && (!mix.transportPlaying.value || !Number.isFinite(c.origin))) {
          discard()
          notify(mix.t('mixtape.studio.takePlaybackFailed'))
        }
      } else countIn(c, c.start)
    } catch (error) {
      if (take !== c) return
      discard()
      notify(
        mix.t(
          error instanceof DOMException && error.name === 'NotAllowedError'
            ? 'mixtape.studio.inputDenied'
            : 'mixtape.studio.inputUnavailable'
        )
      )
    }
  }

  function key(event: KeyboardEvent) {
    if (!take || !['opening', 'count', 'recording'].includes(phase.value)) return
    if (event.code !== 'Space' && event.code !== 'Escape') return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (!event.repeat) stop()
  }
  function beforeClose(event: BeforeUnloadEvent) {
    if (!take || phase.value === 'opening' || phase.value === 'count') return
    event.preventDefault()
    event.returnValue = false
    closing = true
    if (phase.value === 'failed') void save()
    else stop()
  }
  watch(
    mix.transportPlaying,
    (playing) => {
      if (!playing && take?.playing) stop()
    },
    { flush: 'sync' }
  )
  watch(mix.mixtapePlaylistId, discard, { flush: 'sync' })
  window.addEventListener('keydown', key, true)
  window.addEventListener('beforeunload', beforeClose)
  onScopeDispose(() => {
    window.removeEventListener('keydown', key, true)
    window.removeEventListener('beforeunload', beforeClose)
    discard()
  })
  return {
    phase,
    startSec,
    levels,
    active,
    device,
    devices,
    refreshDevices,
    noise,
    gainDb,
    duckDb,
    elapsed,
    count,
    peak,
    start,
    stop,
    save,
    discard
  }
}
