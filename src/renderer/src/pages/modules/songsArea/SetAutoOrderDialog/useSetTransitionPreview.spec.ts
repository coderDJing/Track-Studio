// Run: pnpm exec vitest run src/renderer/src/pages/modules/songsArea/SetAutoOrderDialog/useSetTransitionPreview.spec.ts
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { effectScope, shallowRef } from 'vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import emitter from '@renderer/utils/mitt'
import { MAIN_WINDOW_VOLUME_CHANGED_EVENT } from '@renderer/utils/windowVolume'
import type { SetAutoOrderSong } from '@shared/setAutoOrder'
import { SET_TRANSITION_RATE } from '@shared/setTransitionAudition'
import { useSetTransitionPreview } from './useSetTransitionPreview'

const song = (setItemId: string): SetAutoOrderSong => ({
  setItemId,
  title: setItemId,
  artist: undefined,
  genre: undefined
})

function clips(seconds = 8) {
  const outgoing = new Float32Array(SET_TRANSITION_RATE * 2 * seconds)
  outgoing.set([0.25, -0.5])
  return { status: 'audition', clips: { outgoing, incoming: new Float32Array(outgoing.length) } }
}

function sourceNode() {
  return {
    start: vi.fn(),
    stop: vi.fn(),
    connect: vi.fn(),
    disconnect: vi.fn(),
    onended: null as (() => void) | null
  }
}

function gainNode() {
  return {
    gain: { value: 0, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() },
    connect: vi.fn(),
    disconnect: vi.fn()
  }
}

class TestContext {
  currentTime = 1
  state = 'suspended'
  resume = vi.fn().mockResolvedValue(undefined)
  close = vi.fn().mockResolvedValue(undefined)
  setSinkId = vi.fn().mockResolvedValue(undefined)
  sources: ReturnType<typeof sourceNode>[] = []
  gains: ReturnType<typeof gainNode>[] = []
  channels: Float32Array[][] = []
  createGain() {
    const gain = gainNode()
    this.gains.push(gain)
    return gain
  }
  createBufferSource() {
    const source = sourceNode()
    this.sources.push(source)
    return source
  }
  createBuffer(count: number, frames: number, rate: number) {
    const channels = Array.from({ length: count }, () => new Float32Array(frames))
    this.channels.push(channels)
    return { duration: frames / rate, getChannelData: (index: number) => channels[index] }
  }
}

function setup() {
  setActivePinia(createPinia())
  const runtime = useRuntimeStore()
  runtime.setting.audioOutputDeviceId = 'cue-output'
  const invoke = vi.fn().mockResolvedValue(clips())
  const contexts: TestContext[] = []
  const scope = effectScope()
  const pair = shallowRef<readonly [SetAutoOrderSong, SetAutoOrderSong] | null>([
    song('a'),
    song('b')
  ])
  const audio = new TestContext()
  vi.stubGlobal('navigator', {})
  vi.stubGlobal('window', {
    electron: { ipcRenderer: { invoke } },
    AudioContext: class {
      constructor() {
        return audio
      }
    },
    __FRKB_AUDIO_CONTEXTS__: contexts
  })
  const preview = scope.run(() => useSetTransitionPreview(() => pair.value, 'set'))!
  return { ...preview, runtime, invoke, scope, pair, audio, contexts }
}

afterEach(() => {
  emitter.all.clear()
  vi.unstubAllGlobals()
})

describe('SET transition audition', () => {
  it('schedules two stereo sources with complementary four-second ramps on the selected output', async () => {
    const { audio, status, toggle, invoke, contexts, scope } = setup()
    await toggle()
    expect(invoke).toHaveBeenCalledWith('setList:auto-order', {
      playlistUuid: 'set',
      action: 'audition',
      fromId: 'a',
      toId: 'b'
    })
    expect(status.value).toBe('playing')
    expect(audio.setSinkId).toHaveBeenCalledWith('cue-output')
    expect(audio.resume).toHaveBeenCalledOnce()
    expect(audio.channels[0].map((channel) => channel[0])).toEqual([0.25, -0.5])
    const [a, b] = audio.sources
    const [main, outgoing, incoming] = audio.gains
    const start = a.start.mock.calls[0][0]
    const join = b.start.mock.calls[0][0]
    expect(join - start).toBeCloseTo(4)
    expect(outgoing.gain.setValueAtTime).toHaveBeenCalledWith(1, join)
    expect(incoming.gain.setValueAtTime).toHaveBeenCalledWith(0, join)
    expect(outgoing.gain.linearRampToValueAtTime).toHaveBeenCalledWith(0, start + 8)
    expect(incoming.gain.linearRampToValueAtTime).toHaveBeenCalledWith(1, start + 8)
    emitter.emit(MAIN_WINDOW_VOLUME_CHANGED_EVENT, 0.35)
    expect(main.gain.value).toBe(0.35)
    expect(contexts).toHaveLength(1)
    b.onended?.()
    expect(status.value).toBe('idle')
    expect(contexts).toHaveLength(0)
    expect(audio.close).toHaveBeenCalledOnce()
    scope.stop()
  })

  it('shortens the overlap for short files and stops both nodes when toggled or dismissed', async () => {
    const { scope, invoke, toggle, audio, status } = setup()
    invoke.mockResolvedValueOnce(clips(1))
    await toggle()
    const [a, b] = audio.sources
    expect(b.start.mock.calls[0][0] - a.start.mock.calls[0][0]).toBeCloseTo(0.5)
    await toggle()
    expect(a.stop).toHaveBeenCalledOnce()
    expect(b.stop).toHaveBeenCalledOnce()
    expect(b.onended).toBeNull()
    expect(status.value).toBe('idle')
    await toggle()
    scope.stop()
    expect(audio.close).toHaveBeenCalledTimes(2)
    expect(status.value).toBe('idle')
  })

  it('cancels pending decoding on pair change and ignores stale replies after a new request', async () => {
    const { scope, invoke, toggle, pair, audio, status } = setup()
    let resolve!: (response: unknown) => void
    invoke.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done
      })
    )
    const pending = toggle()
    expect(status.value).toBe('loading')
    pair.value = [song('b'), song('c')]
    expect(invoke).toHaveBeenLastCalledWith('setList:auto-order', {
      playlistUuid: 'set',
      action: 'cancel-audition'
    })
    await toggle()
    resolve(clips())
    await pending
    expect(status.value).toBe('playing')
    expect(audio.sources).toHaveLength(2)
    pair.value = null
    expect(status.value).toBe('idle')
    expect(audio.close).toHaveBeenCalledOnce()
    scope.stop()
  })

  it('never takes over the main player or decks and blocks unavailable tracks', async () => {
    const { scope, invoke, toggle, pair, runtime, canPreview, playbackBusy, status } = setup()
    pair.value = [song('a'), { ...song('b'), fileMissing: true }]
    await toggle()
    pair.value = [{ ...song('a'), neteasePendingDownload: true }, song('b')]
    expect(canPreview.value).toBe(false)
    pair.value = [song('a'), song('b')]
    runtime.horizontalBrowseDecks.topPlaying = true
    expect(playbackBusy.value).toBe(true)
    await toggle()
    expect(runtime.horizontalBrowseDecks.topPlaying).toBe(true)
    runtime.horizontalBrowseDecks.topPlaying = false
    runtime.playingData.playing = true
    await toggle()
    expect(invoke).not.toHaveBeenCalled()
    expect(runtime.playingData.playing).toBe(true)
    runtime.playingData.playing = false
    await toggle()
    expect(status.value).toBe('playing')
    runtime.horizontalBrowseDecks.bottomPlaying = true
    expect(status.value).toBe('idle')
    expect(runtime.horizontalBrowseDecks.bottomPlaying).toBe(true)
    scope.stop()
  })

  it('cleans up failed IPC and audio routing without playing on the wrong output', async () => {
    const { scope, invoke, toggle, audio, contexts, status } = setup()
    invoke.mockRejectedValueOnce(Error('decoding'))
    await toggle()
    expect(status.value).toBe('error')
    audio.setSinkId.mockRejectedValueOnce(Error('unavailable'))
    await toggle()
    expect(status.value).toBe('error')
    expect(audio.sources).toHaveLength(0)
    expect(contexts).toHaveLength(0)
    expect(audio.close).toHaveBeenCalledOnce()
    scope.stop()
  })

  it('disposes a suspended context and never starts stale playback after a late resume', async () => {
    const { scope, toggle, audio, contexts, status } = setup()
    let release!: () => void
    audio.resume.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        release = resolve
      })
    )
    const pending = toggle()
    await vi.waitFor(() => expect(audio.resume).toHaveBeenCalledOnce())
    scope.stop()
    release()
    await pending
    expect(status.value).toBe('idle')
    expect(audio.sources).toHaveLength(0)
    expect(contexts).toHaveLength(0)
    expect(audio.close).toHaveBeenCalledOnce()
  })
})
