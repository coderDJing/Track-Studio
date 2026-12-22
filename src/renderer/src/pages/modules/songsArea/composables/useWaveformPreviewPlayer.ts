import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import type { LibraryRenamePatch } from '@renderer/utils/libraryDirectoryRename'
import { onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import type { SongsAreaPaneKey } from '@renderer/stores/runtime'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { canPlayHtmlAudio } from '@renderer/pages/modules/songPlayer/webAudioPlayer'
import {
  createAudioContext,
  unregisterAudioContext
} from '@renderer/pages/modules/songPlayer/browserPlayerAudioContext'
import { createAudioSinkRouter, type AudioSink } from '@renderer/utils/audioSinkRouting'
import { isNeteasePreviewUrl } from '@shared/netease'
import emitter from '@renderer/utils/mitt'
import { icloudOpen } from '@renderer/utils/icloudLibrary'
import {
  isIcloudWaveformPreviewSource,
  resolveWaveformPreviewPlayUrl,
  shouldSkipPcmWaveformPreview,
  toSafePreviewUrl
} from '@renderer/utils/icloudWaveformPreviewPlayback'
import {
  resumeTransportAfterWaveformPreview,
  suspendTransportForWaveformPreview
} from '@renderer/utils/exclusivePlayback'
import {
  MAIN_WINDOW_VOLUME_CHANGED_EVENT,
  MAIN_WINDOW_VOLUME_STORAGE_KEY,
  clampVolumeValue,
  readWindowVolume
} from '@renderer/utils/windowVolume'
import type { ISongInfo } from '../../../../../../types/globals'

type AudioElementWithExtensions = HTMLAudioElement & AudioSink
type PreviewPlayPayload = {
  streamOnly?: boolean
  filePath?: string
  startPercent?: number
  song?: ISongInfo
  sourceLibraryName?: string
  sourceSongListUUID?: string
  sourcePane?: SongsAreaPaneKey | ''
}

type PreviewStopPayload = {
  reason?: string
  resumeMain?: boolean
}

type PreviewStopReason = 'explicit' | 'auto-finish' | 'manual-play' | 'switch' | 'cancel' | 'error'

type PauseMainPayload = {
  onPaused?: (wasPlaying: boolean) => void
}

type PreviewPlaybackMode = 'html' | 'pcm'

type PcmDecodePayload = {
  pcmData: unknown
  sampleRate: number
  channels: number
  totalFrames: number
}

const FORCE_PCM_PREVIEW_EXTENSIONS = new Set(['aif', 'aiff'])
let waveformPreviewTransportSessionSequence = 0

const clamp01 = (value: number) => (Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0)

const normalizeExtension = (filePath: string) => {
  const raw = (filePath || '').trim().toLowerCase()
  if (!raw) return ''
  const match = raw.match(/\.([a-z0-9]+)$/i)
  return match ? match[1] : ''
}

const shouldUsePcmPreview = (filePath: string) => {
  if (isNeteasePreviewUrl(filePath) || shouldSkipPcmWaveformPreview(filePath)) return false
  const ext = normalizeExtension(filePath)
  if (FORCE_PCM_PREVIEW_EXTENSIONS.has(ext)) return true
  return !canPlayHtmlAudio(filePath)
}

const normalizeStopReason = (reason?: string): PreviewStopReason => {
  switch (reason) {
    case 'explicit':
    case 'auto-finish':
    case 'manual-play':
    case 'switch':
    case 'error':
      return reason
    default:
      return 'cancel'
  }
}

const normalizePcmData = (pcmData: unknown): Float32Array => {
  if (!pcmData) return new Float32Array(0)
  if (pcmData instanceof Float32Array) return pcmData
  if (pcmData instanceof ArrayBuffer) return new Float32Array(pcmData)
  if (ArrayBuffer.isView(pcmData)) {
    const view = pcmData as ArrayBufferView
    return new Float32Array(view.buffer, view.byteOffset, Math.floor(view.byteLength / 4))
  }
  return new Float32Array(0)
}

export function useWaveformPreviewPlayer() {
  const runtime = useRuntimeStore()
  let streamOnly = false
  const previewActive = ref(false)
  const previewMode = ref<PreviewPlaybackMode>('html')
  const previewFilePath = ref('')
  // 播放中的解码回调仍按打开时的路径校验，界面和快捷键跟随目录改名。
  let displayFilePath = ''
  const previewSong = ref<ISongInfo | null>(null)
  const previewSourceLibraryName = ref('')
  const previewSourceSongListUUID = ref('')
  const previewSourcePane = ref<SongsAreaPaneKey | ''>('')
  const resumeMainPlayer = ref(false)
  const pendingStartPercent = ref(0)
  const playToken = ref(0)
  const pcmFallbackToken = ref(-1)
  const audioElement = shallowRef<AudioElementWithExtensions | null>(null)
  let htmlPlayToken = -1
  const activeSrc = ref('')
  const volumeValue = ref(readWindowVolume(MAIN_WINDOW_VOLUME_STORAGE_KEY))
  let progressRaf: number | null = null
  let stopping = false
  let transportSuspensionSessionId = ''
  let transportSuspensionPromise: Promise<void> | null = null
  let previewPrepare: AbortController | null = null
  const cancelPendingPreviewPrepare = () => {
    previewPrepare?.abort()
    previewPrepare = null
  }

  let pcmContext: AudioContext | null = null
  let pcmGainNode: GainNode | null = null
  let pcmSourceNode: AudioBufferSourceNode | null = null
  let pcmBuffer: AudioBuffer | null = null
  let pcmBufferFilePath = ''
  let pcmStartTime = 0
  let pcmOffset = 0
  const output = createAudioSinkRouter(() =>
    previewMode.value === 'pcm'
      ? (pcmContext as (AudioContext & AudioSink) | null)
      : audioElement.value
  )

  const stopPcmSource = (resetOffset = true) => {
    const source = pcmSourceNode
    if (source) {
      source.onended = null
      try {
        source.stop()
      } catch {}
      try {
        source.disconnect()
      } catch {}
      pcmSourceNode = null
    }
    if (resetOffset) {
      pcmOffset = 0
    }
  }

  const releasePcm = () => {
    stopPcmSource(true)
    pcmBuffer = null
    pcmBufferFilePath = ''
    if (pcmGainNode) {
      try {
        pcmGainNode.disconnect()
      } catch {}
    }
    pcmGainNode = null
    if (pcmContext) {
      try {
        unregisterAudioContext(pcmContext)
        void pcmContext.close().catch(() => {})
      } catch {}
    }
    pcmContext = null
  }

  const ensurePcmContext = (): AudioContext | null => {
    if (pcmContext) return pcmContext
    pcmContext = createAudioContext()
    if (!pcmContext) return null
    pcmGainNode = pcmContext.createGain()
    pcmGainNode.gain.value = volumeValue.value
    pcmGainNode.connect(pcmContext.destination)
    return pcmContext
  }

  const getPcmCurrentTime = () => {
    if (!pcmBuffer) return 0
    if (!pcmSourceNode || !pcmContext) return Math.max(0, pcmOffset)
    const current = pcmContext.currentTime - pcmStartTime
    const duration = Number.isFinite(pcmBuffer.duration) ? pcmBuffer.duration : 0
    if (duration <= 0) return Math.max(0, current)
    return Math.max(0, Math.min(duration, current))
  }

  const emitPreviewState = (
    active: boolean,
    filePath: string | null,
    reason?: PreviewStopReason
  ) => {
    emitter.emit('waveform-preview:state', {
      filePath: filePath || '',
      active,
      reason,
      song: previewSong.value ? { ...previewSong.value } : null,
      sourceLibraryName: previewSourceLibraryName.value || '',
      sourceSongListUUID: previewSourceSongListUUID.value || '',
      sourcePane: previewSourcePane.value || ''
    })
  }

  const emitPreviewProgress = (currentTime?: number) => {
    if (!previewActive.value) return
    const filePath = displayFilePath
    if (!filePath) return

    let duration = 0
    let timeValue = 0

    if (previewMode.value === 'pcm') {
      duration = pcmBuffer && Number.isFinite(pcmBuffer.duration) ? pcmBuffer.duration : 0
      if (duration <= 0) return
      timeValue =
        typeof currentTime === 'number' && Number.isFinite(currentTime)
          ? currentTime
          : getPcmCurrentTime()
    } else {
      const audio = audioElement.value
      if (!audio) return
      duration = Number.isFinite(audio.duration) ? audio.duration : 0
      if (duration <= 0) return
      timeValue =
        typeof currentTime === 'number' && Number.isFinite(currentTime)
          ? currentTime
          : audio.currentTime
    }

    const percent = duration > 0 ? clamp01(timeValue / duration) : 0
    emitter.emit('waveform-preview:progress', {
      filePath,
      percent,
      sourcePane: previewSourcePane.value,
      sourceSongListUUID: previewSourceSongListUUID.value
    })
  }

  const stopProgressLoop = () => {
    if (progressRaf !== null) {
      cancelAnimationFrame(progressRaf)
      progressRaf = null
    }
  }

  const startProgressLoop = () => {
    stopProgressLoop()
    const loop = () => {
      const htmlPlaying = (() => {
        const audio = audioElement.value
        return !!audio && !audio.paused && !audio.ended
      })()
      const pcmPlaying = Boolean(pcmSourceNode)
      const isPlaying = previewMode.value === 'pcm' ? pcmPlaying : htmlPlaying
      if (!isPlaying) {
        progressRaf = null
        return
      }
      emitPreviewProgress()
      progressRaf = requestAnimationFrame(loop)
    }
    progressRaf = requestAnimationFrame(loop)
  }

  const applyVolume = () => {
    const audio = audioElement.value
    if (audio) {
      audio.volume = volumeValue.value
    }
    if (pcmGainNode) {
      pcmGainNode.gain.value = volumeValue.value
    }
  }

  const handleMainWindowVolumeChanged = (value: unknown) => {
    if (typeof value !== 'number' || !Number.isFinite(value)) return
    volumeValue.value = clampVolumeValue(value)
    applyVolume()
  }

  const releasePreviewAudio = () => {
    const audio = audioElement.value
    if (!audio) return
    audioElement.value = null
    activeSrc.value = ''
    audio.pause()
    audio.removeAttribute('src')
    audio.load()
    audio.parentNode?.removeChild(audio)
  }

  const pauseMainPlayerIfNeeded = () => {
    resumeMainPlayer.value = false
    emitter.emit('waveform-preview:pause-main', {
      onPaused: (wasPlaying: boolean) => {
        resumeMainPlayer.value = wasPlaying
      }
    } satisfies PauseMainPayload)
  }

  const acquireTransportSuspension = () => {
    if (transportSuspensionPromise) return transportSuspensionPromise
    waveformPreviewTransportSessionSequence += 1
    transportSuspensionSessionId = `waveform-preview-${Date.now()}-${waveformPreviewTransportSessionSequence}`
    transportSuspensionPromise = suspendTransportForWaveformPreview(transportSuspensionSessionId)
    return transportSuspensionPromise
  }

  const releaseTransportSuspension = () => {
    const sessionId = transportSuspensionSessionId
    const suspensionPromise = transportSuspensionPromise
    transportSuspensionSessionId = ''
    transportSuspensionPromise = null
    if (!sessionId) return
    void (async () => {
      try {
        await suspensionPromise
      } catch {}
      try {
        await resumeTransportAfterWaveformPreview(sessionId)
      } catch {}
    })()
  }

  const stopWaveformPreview = (reason: PreviewStopReason, options?: { resumeMain?: boolean }) => {
    if (!previewActive.value || stopping) return
    stopping = true
    cancelPendingPreviewPrepare()
    const filePath = displayFilePath
    displayFilePath = ''
    previewActive.value = false
    previewMode.value = 'html'
    previewFilePath.value = ''
    pendingStartPercent.value = 0
    pcmFallbackToken.value = -1
    playToken.value += 1
    stopProgressLoop()

    releasePreviewAudio()
    stopPcmSource(true)
    emitPreviewState(false, filePath || null, reason)
    previewSong.value = null
    previewSourceLibraryName.value = ''
    previewSourceSongListUUID.value = ''
    previewSourcePane.value = ''
    releaseTransportSuspension()

    const shouldResume =
      resumeMainPlayer.value &&
      (options?.resumeMain === true ||
        reason === 'explicit' ||
        reason === 'auto-finish' ||
        reason === 'error')
    resumeMainPlayer.value = false
    if (shouldResume) {
      emitter.emit('waveform-preview:resume-main')
    }
    stopping = false
  }

  const tryFallbackToPcmPreview = (filePath: string, startPercent: number, token: number) => {
    if (!filePath) {
      stopWaveformPreview('error')
      return
    }
    // 网易云/iCloud 逻辑键和 ticket 不是可解码的本地磁盘路径，PCM 回退会卡住或假播放。
    if (streamOnly || isNeteasePreviewUrl(filePath) || shouldSkipPcmWaveformPreview(filePath)) {
      stopWaveformPreview('error')
      return
    }
    if (playToken.value !== token) return
    if (!previewActive.value || !sameRendererFilePath(previewFilePath.value, filePath)) return
    if (previewMode.value !== 'html') return
    if (pcmFallbackToken.value === token) {
      stopWaveformPreview('error')
      return
    }
    pcmFallbackToken.value = token
    stopProgressLoop()
    void startPcmPreview(filePath, startPercent, token).catch(() => {
      if (playToken.value !== token) return
      if (!previewActive.value || !sameRendererFilePath(previewFilePath.value, filePath)) return
      stopWaveformPreview('error')
    })
  }

  const ensureAudioElement = () => {
    if (!audioElement.value) {
      const audio = document.createElement('audio')
      audio.preload = 'auto'
      const isCurrent = () =>
        htmlPlayToken === playToken.value &&
        audioElement.value === audio &&
        previewActive.value &&
        previewMode.value === 'html'
      audio.addEventListener('play', () => {
        if (!isCurrent() || audio.paused) return
        emitPreviewProgress()
        startProgressLoop()
      })
      audio.addEventListener('pause', () => {
        if (!isCurrent() || !audio.paused) return
        emitPreviewProgress()
        stopProgressLoop()
      })
      audio.addEventListener('timeupdate', () => {
        if (isCurrent()) emitPreviewProgress()
      })
      audio.addEventListener('ended', () => {
        if (isCurrent() && audio.ended) stopWaveformPreview('auto-finish')
      })
      audio.addEventListener('error', () => {
        if (!isCurrent() || !audio.error) return
        const filePath = previewFilePath.value
        const startPercent = clamp01(pendingStartPercent.value)
        const token = playToken.value
        tryFallbackToPcmPreview(filePath, startPercent, token)
      })
      audioElement.value = audio
      if (!audio.parentNode && typeof document !== 'undefined') {
        audio.style.display = 'none'
        document.body.appendChild(audio)
      }
      applyVolume()
    }
    return audioElement.value
  }

  const playFromPercent = (
    audio: HTMLAudioElement,
    token: number,
    filePath: string,
    startPercent: number
  ) => {
    if (playToken.value !== token) return
    const duration = Number.isFinite(audio.duration) ? audio.duration : 0
    const startTime = duration > 0 ? duration * clamp01(startPercent) : 0
    try {
      if (!filePath.startsWith('blob:') && typeof audio.fastSeek === 'function') {
        audio.fastSeek(startTime)
      } else {
        audio.currentTime = startTime
      }
    } catch {}
    if (audio.paused) {
      const playPromise = audio.play()
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          if (playToken.value !== token) return
          tryFallbackToPcmPreview(filePath, startPercent, token)
        })
      }
    }
    emitPreviewProgress(startTime)
  }

  const decodePreviewPcmBuffer = async (
    filePath: string,
    token: number
  ): Promise<AudioBuffer | null> => {
    const result = (await window.electron.ipcRenderer.invoke(
      'mixtape:decode-for-transport',
      filePath
    )) as PcmDecodePayload

    if (playToken.value !== token) return null
    const pcmData = normalizePcmData(result?.pcmData)
    const sampleRate = Number(result?.sampleRate) || 44100
    const channels = Math.max(1, Number(result?.channels) || 1)
    const totalFrames = Number(result?.totalFrames) || 0
    const frameCount =
      totalFrames > 0
        ? Math.min(totalFrames, Math.floor(pcmData.length / channels))
        : Math.floor(pcmData.length / channels)

    if (!pcmData.length || frameCount <= 0) {
      throw new Error('preview pcm decode empty')
    }

    const ctx = ensurePcmContext()
    if (!ctx) {
      throw new Error('AudioContext unavailable')
    }

    const buffer = ctx.createBuffer(channels, frameCount, sampleRate)
    for (let channel = 0; channel < channels; channel++) {
      const channelData = buffer.getChannelData(channel)
      let readIndex = channel
      for (let i = 0; i < frameCount; i++) {
        channelData[i] = pcmData[readIndex] || 0
        readIndex += channels
      }
    }
    return buffer
  }

  const startPcmPreview = async (filePath: string, startPercent: number, token: number) => {
    previewMode.value = 'pcm'

    releasePreviewAudio()

    let buffer: AudioBuffer | null
    if (pcmBuffer && sameRendererFilePath(pcmBufferFilePath, filePath)) {
      buffer = pcmBuffer
    } else {
      buffer = await decodePreviewPcmBuffer(filePath, token)
      if (
        !buffer ||
        playToken.value !== token ||
        !previewActive.value ||
        !sameRendererFilePath(previewFilePath.value, filePath)
      ) {
        return
      }
      pcmBuffer = buffer
      pcmBufferFilePath = filePath
    }

    const ctx = ensurePcmContext()
    if (!ctx) {
      throw new Error('AudioContext unavailable')
    }

    for (let routing = output.sync(); routing; routing = output.sync()) {
      await routing
      if (playToken.value !== token) return
    }
    if (playToken.value !== token) return
    if (ctx.state === 'suspended') await ctx.resume()

    if (
      playToken.value !== token ||
      !previewActive.value ||
      !sameRendererFilePath(previewFilePath.value, filePath)
    ) {
      return
    }

    stopPcmSource(false)

    const startTime = Math.max(
      0,
      (Number.isFinite(buffer.duration) ? buffer.duration : 0) * clamp01(startPercent)
    )
    const source = ctx.createBufferSource()
    source.buffer = buffer
    if (pcmGainNode) {
      source.connect(pcmGainNode)
    } else {
      source.connect(ctx.destination)
    }

    source.onended = () => {
      if (playToken.value !== token) return
      if (!previewActive.value || !sameRendererFilePath(previewFilePath.value, filePath)) return
      stopWaveformPreview('auto-finish')
    }

    pcmSourceNode = source
    pcmOffset = startTime
    pcmStartTime = ctx.currentTime - startTime
    source.start(0, startTime)
    emitPreviewProgress(startTime)
    startProgressLoop()
  }

  const startWaveformPreviewAudio = async (
    identityPath: string,
    playPath: string,
    startPercent: number,
    token: number
  ) => {
    if (playToken.value !== token) return
    if (!previewActive.value || !sameRendererFilePath(previewFilePath.value, identityPath)) return

    if (!streamOnly && shouldUsePcmPreview(playPath)) {
      if (shouldSkipPcmWaveformPreview(playPath) || shouldSkipPcmWaveformPreview(identityPath)) {
        stopWaveformPreview('error')
        return
      }
      stopProgressLoop()
      void startPcmPreview(playPath, startPercent, token).catch(() => {
        if (playToken.value !== token) return
        if (!previewActive.value || !sameRendererFilePath(previewFilePath.value, identityPath))
          return
        stopWaveformPreview('error')
      })
      return
    }

    stopPcmSource(true)
    const audio = ensureAudioElement()
    if (!audio) return
    applyVolume()

    for (let routing = output.sync(); routing; routing = output.sync()) {
      await routing
      if (playToken.value !== token) return
    }
    if (playToken.value !== token) return
    htmlPlayToken = token
    const nextSrc = toSafePreviewUrl(playPath)
    if (!nextSrc) {
      stopWaveformPreview('error')
      return
    }

    if (activeSrc.value !== nextSrc) {
      audio.pause()
      audio.src = nextSrc
      audio.load()
      activeSrc.value = nextSrc
    } else {
      audio.pause()
    }

    const needsSeek = startPercent > 0 || audio.currentTime !== 0
    audio.muted = needsSeek ? true : false

    const playPromise = audio.play()
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        if (playToken.value !== token) return
        tryFallbackToPcmPreview(playPath, startPercent, token)
      })
    }

    if (!needsSeek) {
      if (audio.readyState >= 1) audio.currentTime = 0
      emitPreviewProgress(0)
      return
    }

    const applySeek = () => {
      if (playToken.value !== token) return
      playFromPercent(audio, token, playPath, startPercent)
      audio.muted = false
    }

    if (audio.readyState >= 1) {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        applySeek()
        return
      }
      audio.muted = false
      const onDurationChange = () => {
        if (playToken.value !== token) {
          audio.removeEventListener('durationchange', onDurationChange)
          return
        }
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          audio.removeEventListener('durationchange', onDurationChange)
          playFromPercent(audio, token, playPath, startPercent)
        }
      }
      audio.addEventListener('durationchange', onDurationChange)
      return
    }

    audio.addEventListener('loadedmetadata', applySeek, { once: true })
  }

  const startWaveformPreview = (payload: PreviewPlayPayload) => {
    const filePath = typeof payload?.filePath === 'string' ? payload.filePath.trim() : ''
    if (!filePath) return

    cancelPendingPreviewPrepare()
    const startPercent = clamp01(payload?.startPercent ?? 0)
    const wasPreviewActive = previewActive.value
    const token = ++playToken.value
    stopProgressLoop()
    stopPcmSource()
    if (sameRendererFilePath(previewFilePath.value, filePath)) audioElement.value?.pause()
    else releasePreviewAudio()
    if (!wasPreviewActive) {
      pauseMainPlayerIfNeeded()
    }
    const suspensionPromise = wasPreviewActive
      ? transportSuspensionPromise || acquireTransportSuspension()
      : acquireTransportSuspension()
    streamOnly = payload.streamOnly === true
    previewActive.value = true
    previewMode.value = 'html'
    previewFilePath.value = filePath
    displayFilePath = filePath
    previewSong.value = payload?.song ? { ...payload.song } : null
    previewSourceLibraryName.value = String(payload?.sourceLibraryName || '').trim()
    previewSourceSongListUUID.value = String(payload?.sourceSongListUUID || '').trim()
    previewSourcePane.value =
      payload?.sourcePane === 'single' ||
      payload?.sourcePane === 'left' ||
      payload?.sourcePane === 'right'
        ? payload.sourcePane
        : ''
    pendingStartPercent.value = startPercent
    emitPreviewState(true, filePath)

    pcmFallbackToken.value = -1

    void suspensionPromise
      .then(async () => {
        if (playToken.value !== token) return
        if (!previewActive.value || !sameRendererFilePath(previewFilePath.value, filePath)) return
        const song = previewSong.value || payload?.song
        const prepare = isIcloudWaveformPreviewSource(song, filePath) ? new AbortController() : null
        previewPrepare = prepare
        let playPath: string | null
        try {
          playPath = await resolveWaveformPreviewPlayUrl(song, filePath, prepare?.signal)
        } finally {
          if (previewPrepare === prepare) previewPrepare = null
        }
        if (playToken.value !== token) return
        if (!previewActive.value || !sameRendererFilePath(previewFilePath.value, filePath)) return
        if (!playPath) {
          stopWaveformPreview('error')
          return
        }
        await startWaveformPreviewAudio(filePath, playPath, startPercent, token)
      })
      .catch(() => {
        if (playToken.value !== token) return
        if (!previewActive.value || !sameRendererFilePath(previewFilePath.value, filePath)) return
        stopWaveformPreview('error')
      })
  }

  const handlePreviewPlay = (payload: PreviewPlayPayload) => {
    startWaveformPreview(payload)
  }

  const handlePreviewStop = (payload?: PreviewStopPayload) => {
    const reason = normalizeStopReason(payload?.reason)
    stopWaveformPreview(reason, { resumeMain: payload?.resumeMain === true })
  }

  const routeActivePreview = (reconnect = false) => {
    if (!previewActive.value) return
    const token = playToken.value
    const pending = reconnect ? output.reconnect() : output.sync()
    void pending?.catch(() => {
      if (playToken.value === token) stopWaveformPreview('error')
    })
  }
  const onDeviceChange = () => routeActivePreview(true)
  const onDirectoryRenamed = (patch: LibraryRenamePatch) => {
    if (!previewActive.value) return
    const next = patch.renamedPath(displayFilePath)
    if (!next) return
    displayFilePath = next
    if (previewSong.value) previewSong.value = patch.song(previewSong.value)
    emitPreviewState(true, next)
    emitPreviewProgress()
  }

  onMounted(() => {
    emitter.on('library/directory-renamed', onDirectoryRenamed)
    emitter.on('waveform-preview:play', handlePreviewPlay)
    emitter.on('waveform-preview:stop', handlePreviewStop)
    emitter.on(MAIN_WINDOW_VOLUME_CHANGED_EVENT, handleMainWindowVolumeChanged)
    navigator.mediaDevices?.addEventListener?.('devicechange', onDeviceChange)
  })

  watch(
    () => runtime.setting.audioOutputDeviceId,
    (deviceId) => {
      output.select(deviceId || '')
      routeActivePreview()
    },
    { immediate: true, flush: 'sync' }
  )

  const resolveActivePreviewSourceIdentity = () => {
    if (!previewActive.value) return ''
    if (previewSourceSongListUUID.value === 'song-cart') return 'song-cart'
    const sourcePane = previewSourcePane.value
    if (sourcePane === 'single' || sourcePane === 'left' || sourcePane === 'right') {
      return runtime.songsAreaPanels.panes[sourcePane]?.songListUUID || ''
    }
    if (previewSourceLibraryName.value === 'IcloudLibrary') {
      return icloudOpen.value ? 'icloud-open' : 'icloud-closed'
    }
    return runtime.songsArea.songListUUID
  }

  watch(
    () => [playToken.value, resolveActivePreviewSourceIdentity()] as const,
    ([nextToken, nextValue], [prevToken, prevValue]) => {
      if (nextToken !== prevToken) return
      if (!previewActive.value || nextValue === prevValue) return
      if (previewSourceSongListUUID.value === 'song-cart') return
      stopWaveformPreview('switch')
    }
  )

  onUnmounted(() => {
    emitter.off('library/directory-renamed', onDirectoryRenamed)
    emitter.off('waveform-preview:play', handlePreviewPlay)
    emitter.off('waveform-preview:stop', handlePreviewStop)
    emitter.off(MAIN_WINDOW_VOLUME_CHANGED_EVENT, handleMainWindowVolumeChanged)
    navigator.mediaDevices?.removeEventListener?.('devicechange', onDeviceChange)
    stopWaveformPreview('cancel')
    stopProgressLoop()
    releasePcm()
    releasePreviewAudio()
  })
}
