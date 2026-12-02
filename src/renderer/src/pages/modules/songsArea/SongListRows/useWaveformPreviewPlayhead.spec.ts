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
  const state = scope.run(() => useWaveformPreviewPlayhead(rows, redraw))!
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
