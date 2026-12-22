import { expect, it, vi } from 'vitest'
import { effectScope, nextTick, shallowRef } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import { qqOnlineTrackPath } from '@shared/qqMusic'
import emitter from '@renderer/utils/mitt'
import { useWaveformPreviewPlayhead } from './useWaveformPreviewPlayhead'

const origin = { id: 'liked', mid: '00123456789abc', title: 'Track' }
const online = qqOnlineTrackPath(origin.id, origin.mid)
const disk = 'D:/music/track.flac'
const song = (filePath: string): ISongInfo => ({
  qqMusicOrigin: origin,
  filePath,
  fileName: 'Track',
  fileFormat: '',
  cover: null,
  title: 'Track',
  duration: '3:00',
  artist: undefined,
  album: undefined,
  genre: undefined,
  label: undefined,
  bitrate: undefined,
  container: undefined
})
it.each([
  [online, disk],
  [disk, online]
])('keeps the playhead on a QQ row when %s becomes %s', async (start, end) => {
  const scope = effectScope()
  const rows = shallowRef([{ song: song(start) }])
  const redraw = vi.fn()
  const state = scope.run(() =>
    useWaveformPreviewPlayhead(rows, redraw, {
      sourcePaneKey: shallowRef(''),
      sourceSongListUUID: shallowRef('')
    })
  )!
  try {
    emitter.emit('waveform-preview:state', { filePath: start, song: song(start), active: true })
    emitter.emit('waveform-preview:progress', { filePath: start, percent: 0.37 })
    await nextTick()
    rows.value = [{ song: song(end) }]
    await nextTick()
    expect(redraw).toHaveBeenCalledWith(end)
    expect(state.getWaveformPreviewPlayheadStyle(end)).toEqual({ left: '37%' })
    emitter.emit('waveform-preview:progress', { filePath: start, percent: 0.53 })
    expect(state.getWaveformPreviewPlayheadStyle(end)).toEqual({ left: '53%' })
    emitter.emit('waveform-preview:state', { filePath: start, active: false })
    expect(state.isWaveformPreviewActive(end)).toBe(false)
  } finally {
    scope.stop()
  }
})

it.each(['set-a', 'set-b'])(
  'only paints the source pane when the other pane shows %s',
  async (list) => {
    const scope = effectScope()
    const rows = shallowRef([{ song: song(disk) }])
    const left = { sourcePane: 'left', sourceSongListUUID: 'set-a', filePath: disk }
    const right = { sourcePane: 'right', sourceSongListUUID: list, filePath: disk }
    const leftDraw = vi.fn()
    const rightDraw = vi.fn()
    const rightList = shallowRef(list)
    const a = scope.run(() =>
      useWaveformPreviewPlayhead(rows, leftDraw, {
        sourcePaneKey: shallowRef('left'),
        sourceSongListUUID: shallowRef('set-a')
      })
    )!
    const b = scope.run(() =>
      useWaveformPreviewPlayhead(rows, rightDraw, {
        sourcePaneKey: shallowRef('right'),
        sourceSongListUUID: rightList
      })
    )!
    try {
      a.beginPreview(song(disk), 0.15)
      emitter.emit('waveform-preview:state', { ...left, active: true })
      emitter.emit('waveform-preview:progress', { ...left, percent: 0.3 })
      expect(a.getWaveformPreviewPlayheadStyle(disk)).toEqual({ left: '30%' })
      expect(rightDraw).not.toHaveBeenCalled()
      expect(b.isWaveformPreviewActive(disk)).toBe(false)
      leftDraw.mockClear()
      b.beginPreview(song(disk), 0.5)
      emitter.emit('waveform-preview:state', { ...right, active: true })
      emitter.emit('waveform-preview:progress', { ...right, percent: 0.6 })
      emitter.emit('waveform-preview:state', { ...left, active: false })
      expect(a.isWaveformPreviewActive(disk)).toBe(false)
      expect(leftDraw).toHaveBeenCalledExactlyOnceWith(disk)
      expect(b.getWaveformPreviewPlayheadStyle(disk)).toEqual({ left: '60%' })
      rightList.value = 'another-list'
      await nextTick()
      emitter.emit('waveform-preview:progress', { ...right, percent: 0.7 })
      expect(b.isWaveformPreviewActive(disk)).toBe(false)
    } finally {
      scope.stop()
    }
  }
)
