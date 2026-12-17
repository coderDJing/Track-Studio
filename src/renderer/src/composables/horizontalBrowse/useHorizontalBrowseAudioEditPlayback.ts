import { onUnmounted, ref, watch, type Ref } from 'vue'
import {
  ensureTransportSequencerWorkletModule,
  createTransportSequencedBufferSource,
  type TransportPlayableSource
} from '@renderer/composables/mixtape/timelineTransportPlayableSource'
import type { TransportPlaybackSequence } from '@renderer/composables/mixtape/timelineTransportPlaybackSequence'
import { buildAudioEditPlaybackSequence, type AudioEditClip } from '@shared/audioEditTimeline'
import { createAudioSinkRouter, type AudioSink } from '@renderer/utils/audioSinkRouting'
import { clampVolumeValue } from '@renderer/utils/windowVolume'

type UseHorizontalBrowseAudioEditPlaybackParams = {
  filePath: Ref<string>
  decodeFilePath: Readonly<Ref<string>>
  pitchSemitones: Readonly<Ref<number>>
  clips: Ref<AudioEditClip[]>
  enabled: Ref<boolean>
  volume?: Readonly<Ref<number>>
  outputDeviceId?: Readonly<Ref<string>>
}

const fillAudioBufferFromInterleavedPcm = (
  buffer: AudioBuffer,
  pcmData: Float32Array,
  channels: number,
  frameCount: number
) => {
  for (let channelIndex = 0; channelIndex < channels; channelIndex += 1) {
    const channel = buffer.getChannelData(channelIndex)
    for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
      channel[frameIndex] = pcmData[frameIndex * channels + channelIndex] || 0
    }
  }
}

const toFloat32Array = (value: unknown): Float32Array => {
  if (value instanceof Float32Array) return value
  if (ArrayBuffer.isView(value)) {
    const view = value as ArrayBufferView
    return new Float32Array(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength))
  }
  if (value instanceof ArrayBuffer) return new Float32Array(value)
  return new Float32Array()
}

const buildSequence = (clips: AudioEditClip[]): TransportPlaybackSequence => {
  const built = buildAudioEditPlaybackSequence(clips)
  return {
    totalPlanSec: built.totalPlanSec,
    segments: built.segments.map((segment, index) => ({
      key: `audio-edit-${index}`,
      localStartSec: segment.planStartSec,
      localEndSec: segment.planEndSec,
      baseLocalStartSec: segment.planStartSec,
      baseLocalEndSec: segment.planEndSec,
      sourceStartSec: segment.sourceStartSec,
      sourceEndSec: segment.sourceEndSec,
      planStartSec: segment.planStartSec,
      planEndSec: segment.planEndSec
    }))
  }
}

export const useHorizontalBrowseAudioEditPlayback = (
  params: UseHorizontalBrowseAudioEditPlaybackParams
) => {
  const ready = ref(false)
  const preparing = ref(false)
  const prepareError = ref('')
  const playing = ref(false)
  const playheadSec = ref(0)
  const sourceBuffer = ref<AudioBuffer | null>(null)
  let audioCtx: AudioContext | null = null
  let masterGain: GainNode | null = null
  const resolveVolume = () => clampVolumeValue(params.volume?.value ?? 1)
  const sinkRouter = createAudioSinkRouter(() =>
    audioCtx && audioCtx.state !== 'closed' ? (audioCtx as unknown as AudioSink) : null
  )
  sinkRouter.select(String(params.outputDeviceId?.value || ''))
  let playable:
    | (TransportPlayableSource & {
        setPitchScale?: (scale: number) => void
        seekTo?: (offset: number) => void
      })
    | null = null
  let playableGain: GainNode | null = null
  let preparingPitch = false
  let playRequest = 0
  let playRequested = false
  let positionTimer: number | null = null
  const handoffTimers = new Set<number>()
  let prepareToken = 0
  let disposed = false

  const clearHandoffTimers = () => {
    for (const timer of handoffTimers) window.clearTimeout(timer)
    handoffTimers.clear()
  }

  let previewGeneration = 0
  let cuePreview: AudioBufferSourceNode | TransportPlayableSource | null = null
  const stopCuePreview = () => {
    previewGeneration++
    const current = cuePreview
    cuePreview = null
    if (!current) return
    try {
      current.onended = null
      current.stop()
    } catch {
      /* 已停止或未启动 */
    }
    try {
      current.disconnect()
    } catch {
      /* 已断开 */
    }
  }

  const auditionCue = async (startSec: number, durationSec: number) => {
    stopCuePreview()
    const generation = previewGeneration
    const ctx = audioCtx
    const buffer = sourceBuffer.value
    if (!ctx || !buffer || !ready.value || playRequested || durationSec <= 0) return
    try {
      if (ctx.state === 'suspended') await ctx.resume()
      await sinkRouter.sync()?.catch(() => {})
      if (generation !== previewGeneration) return
      const { segments } = buildAudioEditPlaybackSequence(params.clips.value)
      const rate = buffer.sampleRate
      const frames = Math.ceil(durationSec * rate)
      const preview = ctx.createBuffer(buffer.numberOfChannels, frames, rate)
      for (const clip of segments) {
        const from = Math.max(startSec, clip.planStartSec)
        const to = Math.min(startSec + durationSec, clip.planEndSec)
        if (to <= from) continue
        const targetStart = Math.round((from - startSec) * rate)
        const targetEnd = Math.min(frames, Math.round((to - startSec) * rate))
        const sourceStart = Math.round((clip.sourceStartSec + from - clip.planStartSec) * rate)
        for (let channel = 0; channel < preview.numberOfChannels; channel++) {
          const samples = buffer.getChannelData(channel)
          preview
            .getChannelData(channel)
            .set(samples.subarray(sourceStart, sourceStart + targetEnd - targetStart), targetStart)
        }
      }
      const semitones = params.pitchSemitones.value
      let node: AudioBufferSourceNode | TransportPlayableSource
      if (semitones) {
        const { createTransportR3Source } =
          await import('@renderer/composables/mixtape/timelineTransportR3Source')
        if (generation !== previewGeneration) return
        node = await createTransportR3Source(ctx, preview, undefined, 2 ** (semitones / 12))
      } else {
        node = ctx.createBufferSource()
        node.buffer = preview
      }
      if (generation !== previewGeneration) {
        node.disconnect()
        return
      }
      cuePreview = node
      node.connect(masterGain ?? ctx.destination)
      node.onended = () => {
        if (cuePreview === node) cuePreview = null
        node.disconnect()
      }
      await node.start(ctx.currentTime)
    } catch (error) {
      if (generation === previewGeneration) {
        stopCuePreview()
        prepareError.value = 'prepare-failed'
        console.error('[audio-edit] cue preview failed', error)
      }
    }
  }

  const applyMasterVolume = (smooth = true) => {
    if (!audioCtx || audioCtx.state === 'closed' || !masterGain) return
    const target = resolveVolume()
    const now = audioCtx.currentTime
    if (smooth && typeof masterGain.gain.setTargetAtTime === 'function') {
      masterGain.gain.cancelScheduledValues(now)
      masterGain.gain.setTargetAtTime(target, now, 0.015)
      return
    }
    masterGain.gain.value = target
  }

  const ensureContext = (sampleRate?: number) => {
    if (disposed) throw new Error('disposed')
    if (audioCtx && audioCtx.state !== 'closed') return audioCtx
    audioCtx = new AudioContext(sampleRate ? { sampleRate } : undefined)
    masterGain = audioCtx.createGain()
    masterGain.gain.value = resolveVolume()
    masterGain.connect(audioCtx.destination)
    sinkRouter.select(String(params.outputDeviceId?.value || ''))
    void sinkRouter.sync()?.catch(() => {})
    return audioCtx
  }

  const stopPositionTimer = () => {
    if (positionTimer === null) return
    window.clearInterval(positionTimer)
    positionTimer = null
  }

  const stopPlayback = async (keepPlayhead = true) => {
    stopCuePreview()
    ++playRequest
    playRequested = false
    stopPositionTimer()
    const current = playable
    playable = null
    playableGain?.disconnect()
    playableGain = null
    preparingPitch = false
    playing.value = false
    if (!keepPlayhead) playheadSec.value = 0
    if (!current) return
    try {
      current.onended = null
      current.stop()
    } catch {
      /* 已停止 */
    }
    try {
      current.disconnect()
    } catch {
      /* 已断开 */
    }
  }

  const startPositionTimer = () => {
    stopPositionTimer()
    positionTimer = window.setInterval(() => {
      const sec = playable?.resolvePlaybackPositionSec()
      if (typeof sec === 'number' && Number.isFinite(sec)) playheadSec.value = Math.max(0, sec)
    }, 30)
  }

  const decodeFile = async (filePath: string, token: number) => {
    const result = await window.electron.ipcRenderer.invoke(
      'mixtape:decode-for-transport',
      filePath
    )
    if (disposed || token !== prepareToken) return null
    const pcmData = toFloat32Array(result?.pcmData)
    const sampleRate = Number(result?.sampleRate) || 44100
    const channels = Math.max(1, Number(result?.channels) || 1)
    const totalFrames = Number(result?.totalFrames) || 0
    const frameCount =
      totalFrames > 0
        ? Math.min(totalFrames, Math.floor(pcmData.length / channels))
        : Math.floor(pcmData.length / channels)
    if (frameCount <= 0) throw new Error('empty')
    const ctx = ensureContext(sampleRate)
    const buffer = ctx.createBuffer(channels, frameCount, sampleRate)
    fillAudioBufferFromInterleavedPcm(buffer, pcmData, channels, frameCount)
    return buffer
  }

  const prepare = async () => {
    if (disposed) return
    const filePath = params.decodeFilePath.value
    const token = (prepareToken += 1)
    ready.value = false
    prepareError.value = ''
    sourceBuffer.value = null
    if (!filePath) {
      preparing.value = false
      return
    }
    preparing.value = true
    try {
      const buffer = await decodeFile(filePath, token)
      if (!buffer || disposed || token !== prepareToken) return
      sourceBuffer.value = buffer
      await ensureTransportSequencerWorkletModule(ensureContext(buffer.sampleRate))
      if (disposed || token !== prepareToken) return
      ready.value = true
    } catch {
      if (disposed || token !== prepareToken) return
      prepareError.value = 'prepare-failed'
      ready.value = false
    } finally {
      if (!disposed && token === prepareToken) preparing.value = false
    }
  }

  const play = async (followPlayingSource = false) => {
    const buffer = sourceBuffer.value
    const ctx = audioCtx
    if (!buffer || !ctx || !params.enabled.value) return false
    stopCuePreview()
    const request = ++playRequest
    playRequested = true
    let next: typeof playable = null
    try {
      if (ctx.state === 'suspended') await ctx.resume()
      await sinkRouter.sync()?.catch(() => {})
      if (request !== playRequest) return false
      const sequence = buildSequence(params.clips.value)
      if (sequence.totalPlanSec <= 0) {
        await stopPlayback()
        return false
      }
      const semitones = params.pitchSemitones.value
      preparingPitch = semitones !== 0
      if (semitones) {
        const { createTransportR3Source } =
          await import('@renderer/composables/mixtape/timelineTransportR3Source')
        if (request !== playRequest) return false
        next = await createTransportR3Source(ctx, buffer, sequence, 2 ** (semitones / 12))
      } else {
        next = createTransportSequencedBufferSource(ctx, buffer, sequence)
      }
      if (request !== playRequest) {
        next.disconnect()
        return false
      }
      next.setPitchScale?.(2 ** (params.pitchSemitones.value / 12))
      const previous = playable
      const previousGain = playableGain
      const handoff = Boolean(followPlayingSource && previous && previousGain && playing.value)
      const position = handoff
        ? (previous?.resolvePlaybackPositionSec() ?? playheadSec.value)
        : playheadSec.value
      const startSec = position >= sequence.totalPlanSec - 0.0001 ? 0 : Math.max(0, position)
      if (handoff) await next.prepareStart?.(startSec)
      if (request !== playRequest || !playRequested) {
        next.disconnect()
        return false
      }
      next.setPitchScale?.(2 ** (params.pitchSemitones.value / 12))
      const startTime = ctx.currentTime
      const gain = ctx.createGain()
      if (previous && previousGain) {
        previous.onended = null
        if (handoff) {
          const end = startTime + 0.005
          previousGain.gain.setValueAtTime(1, startTime)
          previousGain.gain.linearRampToValueAtTime(0, end)
          previous.stop(end)
          const timer = window.setTimeout(() => {
            handoffTimers.delete(timer)
            try {
              previous.disconnect()
            } catch {}
            try {
              previousGain.disconnect()
            } catch {}
          }, 30)
          handoffTimers.add(timer)
          gain.gain.setValueAtTime(0, startTime)
          gain.gain.linearRampToValueAtTime(1, end)
        } else {
          previous.stop()
          previous.disconnect()
          previousGain.disconnect()
        }
      }
      playable = next
      playableGain = gain
      next.connect(gain)
      gain.connect(masterGain ?? ctx.destination)
      next.onended = () => {
        if (playable !== next) return
        playRequested = false
        playing.value = false
        playheadSec.value = sequence.totalPlanSec
        stopPositionTimer()
      }
      playheadSec.value = startSec
      await next.start(startTime, startSec)
      if (request !== playRequest || !playRequested) return false
      playing.value = true
      startPositionTimer()
      return true
    } catch (error) {
      if (next && playable !== next) next.disconnect()
      if (request === playRequest) {
        await stopPlayback()
        prepareError.value = 'prepare-failed'
        console.error('[audio-edit] playback failed', error)
      }
      return false
    } finally {
      if (request === playRequest) preparingPitch = false
    }
  }

  watch(params.pitchSemitones, (semitones) => {
    stopCuePreview()
    if (playable?.setPitchScale) playable.setPitchScale(2 ** (semitones / 12))
    else if (playRequested && semitones && !preparingPitch) void play(true)
  })

  const reloadSource = async () => {
    await stopPlayback(true)
    if (!params.enabled.value) return
    await prepare()
  }

  const pause = async () => {
    const sec = playable?.resolvePlaybackPositionSec()
    if (typeof sec === 'number' && Number.isFinite(sec)) playheadSec.value = Math.max(0, sec)
    await stopPlayback(true)
  }

  const seek = async (seconds: number) => {
    playheadSec.value = Math.max(0, Number(seconds) || 0)
    if (!playRequested) return
    if (playing.value && playable?.seekTo) playable.seekTo(playheadSec.value)
    else await play()
  }

  const toggle = async () => {
    if (playRequested) {
      await pause()
      return
    }
    await play()
  }

  watch(
    () => params.filePath.value,
    () => {
      ++prepareToken
      void stopPlayback(false)
      if (params.enabled.value) void prepare()
    }
  )

  watch(
    () => params.enabled.value,
    (enabled) => {
      if (!enabled) {
        ++prepareToken
        ready.value = false
        preparing.value = false
        void stopPlayback(true)
        return
      }
      void prepare()
    },
    { immediate: true }
  )

  watch(
    () => params.clips.value,
    async () => {
      if (!playRequested) return
      await play()
    },
    { deep: true }
  )

  watch(
    () => params.volume?.value,
    () => {
      applyMasterVolume(true)
    }
  )

  watch(
    () => params.outputDeviceId?.value,
    (deviceId) => {
      sinkRouter.select(String(deviceId || ''))
      void sinkRouter.sync()?.catch(() => {})
    }
  )

  onUnmounted(() => {
    disposed = true
    prepareToken += 1
    clearHandoffTimers()
    void stopPlayback(false)
    try {
      masterGain?.disconnect()
    } catch {}
    masterGain = null
    if (audioCtx && audioCtx.state !== 'closed') void audioCtx.close()
    audioCtx = null
  })

  return {
    ready,
    preparing,
    prepareError,
    playing,
    playheadSec,
    sourceBuffer,
    play,
    pause,
    seek,
    toggle,
    stopPlayback,
    reloadSource,
    auditionCue,
    stopCuePreview
  }
}
