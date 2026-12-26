// @vitest-environment ./tests/vueClientEnvironment.ts
import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import type { UsbCleanupItem } from '@shared/pioneerUsbCleanup'
import { HostNode, renderer, nodes, flush, text } from '../../../../../../../tests/vueHost'
import emitter from '@renderer/utils/mitt'
import { cleanupAudioPath, cleanupPlayhead, subscribeCleanupWaveform } from './usbCleanupMedia'
import UsbCleanupPlayer from './UsbCleanupPlayer.vue'

vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
vi.mock('@renderer/components/bubbleBoxTrigger.vue', () => ({ default: 'span' }))
vi.mock('@renderer/components/WindowVolumeDial.vue', () => ({ default: 'dial' }))

const drive = { path: 'E:\\', usbUuid: 'alpha', libraryType: 'deviceLibrary' } as const
const row: UsbCleanupItem = {
  id: '1',
  path: 'Contents/音乐/example.flac',
  kind: 'unassigned',
  durationSec: 160,
  bytes: 42
}
afterEach(() => vi.unstubAllGlobals())

it('builds the correct local playback path for either drive style', () => {
  expect(cleanupAudioPath(drive, row)).toBe('E:\\Contents\\音乐\\example.flac')
  expect(cleanupAudioPath({ ...drive, path: '/Volumes/SET/' }, row)).toBe(
    '/Volumes/SET/Contents/音乐/example.flac'
  )
})

it('shares visible requests, drops off-screen rows, and isolates rescans', async () => {
  const request = { rootPath: drive.path, usbUuid: 'alpha', runId: 'run', id: 'a' }
  const resolved = { ok: true, result: { duration: 100 } }
  const invoke = vi.fn().mockResolvedValue(resolved)
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  const first = vi.fn(),
    second = vi.fn(),
    abandoned = vi.fn()
  subscribeCleanupWaveform(request, first)
  subscribeCleanupWaveform(request, second)
  subscribeCleanupWaveform({ ...request, id: 'b' }, abandoned)()
  subscribeCleanupWaveform({ ...request, id: 'c' }, vi.fn())
  subscribeCleanupWaveform({ ...request, id: 'd' }, vi.fn(), true)
  await flush()
  expect(invoke.mock.calls.map(([, arg]) => arg.id)).toEqual(['a', 'd', 'c'])
  expect(abandoned).not.toHaveBeenCalled()
  expect(first).toHaveBeenCalledWith(resolved.result)
  expect(second).toHaveBeenCalledWith(resolved.result)
  subscribeCleanupWaveform(request, first)
  expect(invoke).toHaveBeenCalledTimes(3)
  subscribeCleanupWaveform({ ...request, runId: 'rescan' }, first)
  await flush()
  expect(invoke).toHaveBeenCalledTimes(4)
})

it.each(['theme-light', 'theme-dark'])(
  'pauses, resumes, seeks and releases only its own preview in %s',
  async (theme) => {
    const root = new HostNode('root')
    const track = ref<UsbCleanupItem>(row)
    const play = vi.fn()
    const stop = vi.fn()
    const app = renderer.createApp(
      defineComponent({
        setup: () => () =>
          h('div', { class: theme }, [
            h(UsbCleanupPlayer, {
              track: track.value,
              drive,
              runId: '123',
              hasNext: true,
              hasPrevious: false
            })
          ])
      })
    )
    const click = (label: string) => {
      const handler = nodes(root).find((node) => node.props['aria-label'] === label)?.props.onClick
      if (typeof handler !== 'function') throw Error(label)
      handler()
    }
    const id = { filePath: cleanupAudioPath(drive, row), sourceSongListUUID: 'usb-cleanup:123' }
    emitter.on('waveform-preview:play', play)
    emitter.on('waveform-preview:stop', stop)
    try {
      app.mount(root)
      await flush()
      click('player.play')
      expect(play).toHaveBeenCalledWith({ ...id, startPercent: 0 })
      emitter.emit('waveform-preview:state', { ...id, active: true })
      emitter.emit('waveform-preview:progress', { ...id, percent: 0.25 })
      await flush()
      expect(text(root)).toContain('0:40 / 2:40')
      click('player.pause')
      expect(stop).toHaveBeenCalledWith({ reason: 'cancel' })
      emitter.emit('waveform-preview:state', { ...id, active: false, reason: 'cancel' })
      await flush()
      click('player.play')
      expect(play).toHaveBeenLastCalledWith({ ...id, startPercent: 0.25 })
      emitter.emit('waveform-preview:state', { ...id, active: true })
      const seek = nodes(root).find((node) => node.type === 'input')?.props.onChange
      if (typeof seek !== 'function') throw Error('seek')
      seek({ target: { valueAsNumber: 0.75 } })
      expect(play).toHaveBeenLastCalledWith({ ...id, startPercent: 0.75 })
      track.value = { ...row, id: '2', path: 'Contents/other.wav' }
      await flush()
      expect(stop).toHaveBeenCalledWith({ reason: 'explicit' })
      expect(cleanupPlayhead.value).toBeNull()
      emitter.emit('waveform-preview:state', { ...id, active: true, sourceSongListUUID: 'other' })
    } finally {
      app.unmount()
      emitter.off('waveform-preview:play', play)
      emitter.off('waveform-preview:stop', stop)
    }
    expect(stop).toHaveBeenCalledTimes(2)
  }
)
