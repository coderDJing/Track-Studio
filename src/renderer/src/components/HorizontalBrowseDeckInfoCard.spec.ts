// Run: pnpm exec vitest run src/renderer/src/components/HorizontalBrowseDeckInfoCard.spec.ts
import { createPinia, setActivePinia } from 'pinia'
import { h, shallowRef } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { flush, HostNode, nodes, renderer, text } from '../../../../tests/vueHost'
import { buildLiteSongInfo } from '../../../main/services/songInfoLite'
import { useHorizontalBrowseDeckSongs } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDeckSongs'
import { useHorizontalBrowseDeckSongSync } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseDeckSongSync'
import emitter from '@renderer/utils/mitt'
import { TRACK_ATTRIBUTES_UPDATED_EVENT } from '@renderer/utils/trackAttributesEdit'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { startPlayerSongDrag, endPlayerSongDrag } from '@renderer/utils/songCart/playerSongDrag'
import HorizontalBrowseDeckInfoCard from './HorizontalBrowseDeckInfoCard.vue'

vi.mock('./bubbleBox.vue', () => ({ default: { render: () => null } }))
vi.mock('@renderer/utils/songCart/playerSongDrag', () => ({
  startPlayerSongDrag: vi.fn(),
  endPlayerSongDrag: vi.fn(),
  endPlayerSongDragForOrigin: vi.fn()
}))
afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

it.each(['top', 'bottom'] as const)('封面只在单击时弹出，拖拽保留 %s 轨来源', async (deck) => {
  const pinia = createPinia()
  setActivePinia(pinia)
  vi.stubGlobal('HTMLElement', HostNode)
  vi.stubGlobal('window', {
    electron: { ipcRenderer: { invoke: vi.fn() } },
    removeEventListener: vi.fn()
  })
  const song = shallowRef<ReturnType<typeof buildLiteSongInfo> | null>(
    buildLiteSongInfo('D:/Music/track.wav')
  )
  const decks = useRuntimeStore().horizontalBrowseDecks
  decks.topSongListUUID = 'top-list'
  decks.bottomSongListUUID = 'bottom-list'
  const eject = vi.fn()
  const root = new HostNode('root')
  const app = renderer.createApp({
    render: () =>
      h(HorizontalBrowseDeckInfoCard, {
        deck,
        song: song.value,
        beatSyncEnabled: false,
        beatSyncPending: false,
        masterActive: false,
        masterPending: false,
        masterFailed: false,
        keyHighlighted: false,
        onEjectSong: eject
      })
  })
  app.use(pinia).mount(root)
  try {
    const cover = () => nodes(root).find((node) => node.props.class === 'deck-info-card__cover')!
    const fire = (name: string, detail = 1) => {
      const handler = cover().props[name]
      if (typeof handler !== 'function') throw new Error('Missing cover event ' + name)
      handler({
        currentTarget: cover(),
        button: 0,
        isPrimary: true,
        detail,
        stopPropagation: vi.fn()
      })
    }
    expect(cover().type).toBe('button')
    expect(cover().props.draggable).toBe(true)
    fire('onPointerdown')
    expect(eject).not.toHaveBeenCalled()
    fire('onClick')
    expect(eject).toHaveBeenCalledTimes(1)
    expect(startPlayerSongDrag).not.toHaveBeenCalled()

    fire('onPointerdown')
    fire('onDragstart')
    expect(startPlayerSongDrag).toHaveBeenCalledWith(
      expect.objectContaining({
        originDeck: deck,
        sourceSongListUUID: deck + '-list',
        song: song.value,
        sourceElement: cover()
      })
    )
    fire('onDragend')
    expect(endPlayerSongDrag).toHaveBeenCalledOnce()
    fire('onClick')
    fire('onPointerdown')
    fire('onPointercancel')
    fire('onClick')
    expect(eject).toHaveBeenCalledTimes(1)

    fire('onPointerdown')
    fire('onClick')
    fire('onClick', 0)
    expect(eject).toHaveBeenCalledTimes(3)
    fire('onPointerdown')
    song.value = buildLiteSongInfo('D:/Music/other.wav')
    await flush()
    fire('onClick')
    expect(eject).toHaveBeenCalledTimes(3)
    song.value = null
    await flush()
    expect(cover().type).toBe('div')
    expect(cover().props.draggable).toBe(false)
    fire('onClick', 0)
    expect(eject).toHaveBeenCalledTimes(3)
  } finally {
    app.unmount()
  }
})

it('收起双轨时只读显示单星和分数，展开后恢复星级编辑', async () => {
  const pinia = createPinia()
  setActivePinia(pinia)
  vi.stubGlobal('window', {
    electron: { ipcRenderer: { invoke: vi.fn() } },
    removeEventListener: vi.fn()
  })
  const compact = shallowRef(true)
  const song = shallowRef(buildLiteSongInfo('D:/Music/track.wav'))
  const root = new HostNode('root')
  const app = renderer.createApp({
    render: () =>
      h(HorizontalBrowseDeckInfoCard, {
        song: song.value,
        compact: compact.value,
        showEnergy: true,
        beatSyncEnabled: false,
        beatSyncPending: false,
        masterActive: false,
        masterPending: false,
        masterFailed: false,
        keyHighlighted: false
      })
  })
  app.use(pinia).mount(root)
  try {
    const find = (name: string) => nodes(root).filter((node) => node.classList.contains(name))
    expect(text(find('deck-info-card__rating')[0])).toBe('☆0')
    song.value = { ...song.value, rating: 5 }
    await flush()
    const [rating] = find('deck-info-card__rating')
    expect(text(rating)).toBe('★5')
    expect(rating.type).toBe('span')
    expect(rating.props.onClick).toBeUndefined()
    expect(find('track-rating-star-btn')).toHaveLength(0)
    expect(find('track-color-trigger')[0].type).toBe('button')

    compact.value = false
    await flush()
    expect(find('deck-info-card__rating')).toHaveLength(0)
    expect(find('track-rating-star-btn')).toHaveLength(5)
    expect(find('track-rating-star-btn')[4].props['aria-pressed']).toBe(true)
  } finally {
    app.unmount()
  }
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
