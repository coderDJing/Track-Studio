// Run: pnpm exec vitest run src/renderer/src/components/HorizontalBrowseDeckInfoCard.spec.ts
import { createPinia, setActivePinia } from 'pinia'
import { h } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { flush, HostNode, nodes, renderer } from '../../../../tests/vueHost'
import { buildLiteSongInfo } from '../../../main/services/songInfoLite'
import { useHorizontalBrowseDeckSongs } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDeckSongs'
import { useHorizontalBrowseDeckSongSync } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDeckSongSync'
import emitter from '@renderer/utils/mitt'
import { TRACK_ATTRIBUTES_UPDATED_EVENT } from '@renderer/utils/trackAttributesEdit'
import HorizontalBrowseDeckInfoCard from './HorizontalBrowseDeckInfoCard.vue'

vi.mock('./bubbleBox.vue', () => ({ default: { render: () => null } }))
afterEach(() => {
  vi.unstubAllGlobals()
})

it('从轨道设置或清除星级后，同曲两轨都显示已保存的评分', async () => {
  const pinia = createPinia()
  setActivePinia(pinia)
  const ipc = { on: vi.fn(), removeListener: vi.fn(), invoke: vi.fn() }
  vi.stubGlobal('window', { electron: { ipcRenderer: ipc }, removeEventListener: vi.fn() })
  vi.stubGlobal('HTMLElement', HostNode)
  const decks = useHorizontalBrowseDeckSongs()
  const song = buildLiteSongInfo('D:/Music/track.wav')
  decks.setDeckSong('top', song)
  decks.setDeckSong('bottom', { ...song })
  const setDeckSong = vi.fn(decks.setDeckSong)
  const { disposeSongSync } = useHorizontalBrowseDeckSongSync({
    ...decks,
    setDeckSong,
    syncDeckDefaultCue: vi.fn(),
    setDeckBeatGridToNative: vi.fn(),
    assignSongToDeck: vi.fn()
  })
  const root = new HostNode('root')
  const app = renderer.createApp({
    render: () =>
      h(HorizontalBrowseDeckInfoCard, {
        deck: 'top',
        song: decks.topDeckSong.value,
        beatSyncEnabled: false,
        beatSyncPending: false,
        masterActive: false,
        masterPending: false,
        masterFailed: false,
        keyHighlighted: false
      })
  })
  app.use(pinia)
  const onUpdate = ipc.on.mock.calls.find(([name]) => name === 'song-track-attributes-updated')?.[1]
  try {
    app.mount(root)
    const stars = () =>
      nodes(root).filter((node) => node.classList.contains('track-rating-star-btn'))
    const filled = () => stars().filter((node) => node.classList.contains('is-filled')).length
    const fourth = stars()[3]
    const { onMouseenter, onClick } = fourth.props
    if (typeof onMouseenter !== 'function' || typeof onClick !== 'function') {
      throw new Error('Missing rating controls')
    }
    expect(onUpdate).toBeTypeOf('function')
    const filePath = song.filePath
    onMouseenter({ currentTarget: fourth })
    onClick({ stopPropagation: vi.fn() })
    expect(ipc.invoke).toHaveBeenCalledWith('song:set-track-attributes', {
      entries: [{ filePath, rating: 4 }]
    })
    onUpdate(undefined, { updates: [{ filePath, rating: 4 }] })
    await flush()
    expect(fourth.props['aria-pressed']).toBe(true)
    expect(filled()).toBe(4)
    expect(decks.bottomDeckSong.value?.rating).toBe(4)

    emitter.emit(TRACK_ATTRIBUTES_UPDATED_EVENT, { updates: [{ filePath, colorId: 2 }] })
    onClick({ stopPropagation: vi.fn() })
    expect(ipc.invoke).toHaveBeenCalledWith('song:set-track-attributes', {
      entries: [{ filePath, rating: 0 }]
    })
    onUpdate(undefined, { updates: [{ filePath, rating: 0 }] })
    await flush()
    expect(filled()).toBe(0)
    expect(decks.bottomDeckSong.value?.rating).toBeUndefined()
    expect(decks.topDeckSong.value?.colorId).toBe(2)
    expect(setDeckSong).not.toHaveBeenCalled()
  } finally {
    disposeSongSync()
    app.unmount()
  }
  expect(ipc.removeListener).toHaveBeenCalledWith('song-track-attributes-updated', onUpdate)
  emitter.emit(TRACK_ATTRIBUTES_UPDATED_EVENT, {
    updates: [{ filePath: song.filePath, rating: 1 }]
  })
  expect(decks.topDeckSong.value?.rating).toBeUndefined()
})
