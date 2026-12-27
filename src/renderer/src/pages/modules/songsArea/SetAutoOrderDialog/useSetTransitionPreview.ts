import { computed, onScopeDispose, ref, watch } from 'vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import {
  createAudioContext,
  unregisterAudioContext
} from '@renderer/pages/modules/songPlayer/browserPlayerAudioContext'
import { createAudioSinkRouter, type AudioSink } from '@renderer/utils/audioSinkRouting'
import { EXCLUSIVE_PLAYBACK_PAUSE_OTHERS_EVENT } from '@renderer/utils/exclusivePlayback'
import emitter from '@renderer/utils/mitt'
import {
  MAIN_WINDOW_VOLUME_CHANGED_EVENT,
  MAIN_WINDOW_VOLUME_STORAGE_KEY,
  clampVolumeValue,
  readWindowVolume
} from '@renderer/utils/windowVolume'
import type { SetAutoOrderResult, SetAutoOrderSong } from '@shared/setAutoOrder'
import {
  SET_TRANSITION_CHANNELS,
  SET_TRANSITION_CLIP_SECONDS,
  SET_TRANSITION_OVERLAP_SECONDS,
  SET_TRANSITION_RATE,
  type SetTransitionClips
} from '@shared/setTransitionAudition'

type PreviewPair = readonly [SetAutoOrderSong, SetAutoOrderSong]
type PreviewStatus = 'idle' | 'loading' | 'playing' | 'error'
type Session = {
  decoding: boolean
  context?: AudioContext
  master?: GainNode
  sources: AudioBufferSourceNode[]
}

function prepareClip(context: AudioContext, master: GainNode, samples: Float32Array) {
  const frames = samples.length / SET_TRANSITION_CHANNELS
  if (
    !(samples instanceof Float32Array) ||
    !Number.isInteger(frames) ||
    frames < 1 ||
    frames > SET_TRANSITION_RATE * SET_TRANSITION_CLIP_SECONDS
  )
    throw Error('invalid-audition-clip')
  const buffer = context.createBuffer(SET_TRANSITION_CHANNELS, frames, SET_TRANSITION_RATE)
  for (let ch = 0; ch < SET_TRANSITION_CHANNELS; ch++) {
    const channel = buffer.getChannelData(ch)
    for (let i = 0; i < frames; i++) channel[i] = samples[i * SET_TRANSITION_CHANNELS + ch]
  }
  const source = context.createBufferSource()
  source.buffer = buffer
  const gain = context.createGain()
  source.connect(gain)
  gain.connect(master)
  return { source, duration: buffer.duration, gain: gain.gain }
}

function playClips(
  context: AudioContext,
  session: Session,
  clips: SetTransitionClips,
  stop: () => void
) {
  const master = context.createGain()
  session.master = master
  master.gain.value = readWindowVolume(MAIN_WINDOW_VOLUME_STORAGE_KEY)
  master.connect(context.destination)
  const a = prepareClip(context, master, clips.outgoing)
  const b = prepareClip(context, master, clips.incoming)
  session.sources.push(a.source, b.source)
  // 两段共用音频时钟，短曲也保留一半的独立播放时间。
  const overlap = Math.min(SET_TRANSITION_OVERLAP_SECONDS, a.duration / 2, b.duration / 2)
  const fade = Math.min(0.01, overlap / 2)
  const start = context.currentTime + 0.02
  const endA = start + a.duration
  const join = endA - overlap
  const endB = join + b.duration
  a.gain.setValueAtTime(0, start)
  a.gain.linearRampToValueAtTime(1, start + fade)
  a.gain.setValueAtTime(1, join)
  a.gain.linearRampToValueAtTime(0, endA)
  b.gain.setValueAtTime(0, join)
  b.gain.linearRampToValueAtTime(1, endA)
  b.gain.setValueAtTime(1, endB - fade)
  b.gain.linearRampToValueAtTime(0, endB)
  b.source.onended = stop
  a.source.start(start)
  b.source.start(join)
}

export function useSetTransitionPreview(getPair: () => PreviewPair | null, playlistUuid: string) {
  const runtime = useRuntimeStore()
  const status = ref<PreviewStatus>('idle')
  const playbackBusy = computed(
    () =>
      runtime.playingData.playing ||
      runtime.horizontalBrowseDecks.topPlaying ||
      runtime.horizontalBrowseDecks.bottomPlaying
  )
  const canPreview = computed(() => {
    const pair = getPair()
    return (
      !!pair &&
      !playbackBusy.value &&
      pair[0].setItemId !== pair[1].setItemId &&
      pair.every((song) => !!song.setItemId && !song.fileMissing && !song.neteasePendingDownload)
    )
  })
  let active: Session | null = null
  const output = createAudioSinkRouter(() => (active?.context as AudioSink | undefined) ?? null)

  function stop() {
    const session = active
    active = null
    status.value = 'idle'
    if (!session) return
    if (session.decoding) {
      void window.electron.ipcRenderer
        .invoke('setList:auto-order', {
          playlistUuid,
          action: 'cancel-audition'
        })
        .catch(() => {})
    }
    for (const source of session.sources) {
      source.onended = null
      try {
        source.stop()
      } catch {}
      source.disconnect()
    }
    session.master?.disconnect()
    if (session.context) {
      unregisterAudioContext(session.context)
      void session.context.close().catch(() => {})
    }
  }

  function fail(session: Session) {
    if (active !== session) return
    stop()
    status.value = 'error'
  }

  async function toggle() {
    if (active) return stop()
    const pair = getPair()
    if (!pair || !canPreview.value) return
    const session: Session = { decoding: true, sources: [] }
    active = session
    status.value = 'loading'
    try {
      const response: SetAutoOrderResult = await window.electron.ipcRenderer.invoke(
        'setList:auto-order',
        {
          playlistUuid,
          action: 'audition',
          fromId: pair[0].setItemId,
          toId: pair[1].setItemId
        }
      )
      session.decoding = false
      if (active !== session) return
      if (response.status === 'cancelled') return stop()
      if (response.status !== 'audition') return fail(session)
      const context = createAudioContext()
      if (!context) return fail(session)
      session.context = context
      await output.sync()
      if (active !== session) return
      if (context.state === 'suspended') await context.resume()
      if (active !== session) return
      playClips(context, session, response.clips, () => {
        if (active === session) stop()
      })
      status.value = 'playing'
    } catch {
      session.decoding = false
      fail(session)
    }
  }

  function routeOutput(reconnect = false) {
    const session = active
    if (!session?.context) return
    const pending = reconnect ? output.reconnect() : output.sync()
    void pending?.catch(() => fail(session))
  }
  function onDeviceChange() {
    routeOutput(true)
  }
  function onVolume(value: unknown) {
    if (active?.master && typeof value === 'number' && Number.isFinite(value)) {
      active.master.gain.value = clampVolumeValue(value)
    }
  }
  watch([() => getPair()?.[0].setItemId, () => getPair()?.[1].setItemId, canPreview], stop, {
    flush: 'sync'
  })
  watch(
    () => runtime.setting.audioOutputDeviceId,
    (device) => {
      output.select(device || '')
      routeOutput()
    },
    { immediate: true, flush: 'sync' }
  )
  emitter.on(EXCLUSIVE_PLAYBACK_PAUSE_OTHERS_EVENT, stop)
  emitter.on('waveform-preview:play', stop)
  emitter.on(MAIN_WINDOW_VOLUME_CHANGED_EVENT, onVolume)
  navigator.mediaDevices?.addEventListener?.('devicechange', onDeviceChange)
  onScopeDispose(() => {
    emitter.off(EXCLUSIVE_PLAYBACK_PAUSE_OTHERS_EVENT, stop)
    emitter.off('waveform-preview:play', stop)
    emitter.off(MAIN_WINDOW_VOLUME_CHANGED_EVENT, onVolume)
    navigator.mediaDevices?.removeEventListener?.('devicechange', onDeviceChange)
    stop()
  })
  return { status, playbackBusy, canPreview, toggle, stop }
}
