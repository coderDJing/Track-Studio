import { afterEach, expect, it, vi } from 'vitest'
import { WebAudioPlayer } from './webAudioPlayer'
import {
  reportBrowserOutputResult,
  showBrowserOutputBlocked
} from './browserPlayerOutputPreference'

vi.mock('./browserPlayerAudioContext', () => ({
  createAudioContext: () => null,
  unregisterAudioContext: vi.fn()
}))
vi.mock('./browserPlayerOutputPreference', () => ({
  reportBrowserOutputResult: vi.fn(),
  showBrowserOutputBlocked: vi.fn()
}))

let player: WebAudioPlayer | undefined
afterEach(() => {
  player?.destroy()
  player = undefined
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

function setup() {
  const audio = {
    src: '',
    volume: 1,
    currentTime: 0,
    duration: 30,
    readyState: 1,
    paused: true,
    ended: false,
    parentNode: null,
    style: {},
    setAttribute: vi.fn(),
    removeAttribute: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    load: vi.fn(),
    play: vi.fn(async () => {}),
    pause: vi.fn(),
    setSinkId: vi.fn<(id: string) => Promise<void>>().mockResolvedValue(undefined)
  }
  vi.stubGlobal('document', {
    createElement: () => audio,
    body: { appendChild: vi.fn() }
  })
  vi.stubGlobal('window', {
    setTimeout,
    clearTimeout
  })
  return { instance: (player = new WebAudioPlayer()), audio }
}

it('waits for direct HTML audio routing when no analysis context exists', async () => {
  const { instance, audio } = setup()
  let enable!: () => void
  audio.setSinkId.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        enable = resolve
      })
  )
  await instance.setOutputDevice('usb')
  instance.loadFile('/music/track.mp3')
  instance.play()
  await vi.waitFor(() => expect(audio.setSinkId).toHaveBeenCalledWith('usb'))
  expect(audio.play).not.toHaveBeenCalled()
  enable()
  await vi.waitFor(() => expect(audio.play).toHaveBeenCalledTimes(1))
})

it('reports a blocked output separately and allows the same track to play after selecting another device', async () => {
  const { instance, audio } = setup()
  audio.setSinkId.mockRejectedValueOnce(new Error('unplugged'))
  await instance.setOutputDevice('usb')
  const trackError = vi.fn()
  instance.on('error', trackError)
  instance.loadFile('/music/track.mp3')
  instance.play()
  await vi.waitFor(() => expect(showBrowserOutputBlocked).toHaveBeenCalledOnce())
  expect(reportBrowserOutputResult).toHaveBeenCalledWith('usb', expect.any(Error))
  expect(trackError).not.toHaveBeenCalled()
  expect(audio.play).not.toHaveBeenCalled()
  await instance.setOutputDevice('')
  instance.play()
  expect(audio.play).toHaveBeenCalledOnce()
})
