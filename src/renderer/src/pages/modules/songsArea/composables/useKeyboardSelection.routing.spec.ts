import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
// Run: pnpm exec vitest run src/renderer/src/pages/modules/songsArea/composables/useKeyboardSelection.routing.spec.ts
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createRenderer, defineComponent, h, ref, nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import type { KeyHandler, HotkeysEvent } from 'hotkeys-js'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { useKeyboardSelection } from './useKeyboardSelection'
import type { ISongInfo } from 'src/types/globals'

const { handlers } = vi.hoisted(() => ({ handlers: new Map<string, KeyHandler>() }))
vi.mock('hotkeys-js', () => ({
  default: Object.assign(
    (keys: string, _scope: string, callback: KeyHandler) => handlers.set(keys, callback),
    { unbind: (keys: string) => handlers.delete(keys) }
  )
}))
vi.mock('@renderer/components/confirmDialog', () => ({ default: vi.fn() }))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
vi.mock('@renderer/utils/libraryUtils', () => ({ default: { getLibraryTreeByUUID: () => null } }))

const renderer = createRenderer<object, object>({
  createElement: () => ({}),
  createText: () => ({}),
  createComment: () => ({}),
  insert: () => {},
  remove: () => {},
  setText: () => {},
  setElementText: () => {},
  patchProp: () => {},
  parentNode: () => null,
  nextSibling: () => null
})
const press = (keys: string) => handlers.get(keys)?.({} as KeyboardEvent, {} as HotkeysEvent)

beforeEach(() => {
  setActivePinia(createPinia())
  handlers.clear()
})

describe('keyboard ownership across local and DJ panes', () => {
  it.each([false, true])(
    'routes shortcuts to the active pane with DJ mounted first=%s',
    async (djFirst) => {
      const runtime = useRuntimeStore()
      runtime.songsAreaPanels.splitEnabled = true
      runtime.focusArea = 'songsArea'
      const left = runtime.songsAreaPanels.panes.left
      const right = runtime.songsAreaPanels.panes.right
      left.songListUUID = 'local'
      left.songInfoArr = [{ filePath: 'local.mp3' } as ISongInfo]
      right.songListUUID = 'usb:drive:11'
      right.songInfoArr = [{ filePath: 'usb.mp3', mixtapeItemId: 'usb-row' } as ISongInfo]
      const deleteUsb = vi.fn(async () => {})
      const showUsb = ref(true)
      const local = defineComponent({
        setup() {
          useKeyboardSelection({ runtime, songsAreaState: left, externalViewportHeight: ref(200) })
          return () => null
        }
      })
      const usb = defineComponent({
        setup() {
          useKeyboardSelection({
            runtime,
            songsAreaState: right,
            externalViewportHeight: ref(200),
            readOnly: true,
            onDeleteSelection: deleteUsb
          })
          return () => null
        }
      })
      const app = renderer.createApp({
        render: () =>
          h(
            'div',
            djFirst
              ? [showUsb.value ? h(usb) : null, h(local)]
              : [h(local), showUsb.value ? h(usb) : null]
          )
      })
      app.mount({})
      try {
        runtime.setSongsAreaActivePane('right')
        press('ctrl+a, command+a')
        expect(right.selectedSongFilePath).toEqual(['usb-row'])
        expect(left.selectedSongFilePath).toEqual([])
        press('delete')
        expect(deleteUsb).toHaveBeenCalledOnce()
        runtime.setSongsAreaActivePane('left')
        showUsb.value = false
        await nextTick()
        press('ctrl+a, command+a')
        expect(left.selectedSongFilePath).toEqual(['local.mp3'])
        expect(deleteUsb).toHaveBeenCalledOnce()
      } finally {
        app.unmount()
      }
      expect(handlers.size).toBe(0)
    }
  )
})

it('Delete in the external pane removes only the selected queue entry', () => {
  const runtime = useRuntimeStore()
  const pane = runtime.songsArea
  const first = { filePath: 'first.wav' } as ISongInfo
  const second = { filePath: 'second.wav' } as ISongInfo
  runtime.focusArea = 'songsArea'
  pane.songListUUID = EXTERNAL_PLAYLIST_UUID
  runtime.externalPlaylist.songs = [first, second]
  pane.songInfoArr = [first, second]
  pane.selectedSongFilePath = [first.filePath]
  const app = renderer.createApp(
    defineComponent({
      setup() {
        useKeyboardSelection({ runtime, songsAreaState: pane, externalViewportHeight: ref(200) })
        return () => null
      }
    })
  )
  app.mount({})
  try {
    press('delete')
    expect(runtime.externalPlaylist.songs).toEqual([second])
  } finally {
    app.unmount()
  }
})

it('gates Delete/Shift-range by songsArea focus and supports fixed-anchor Shift selection and Shift+PageUp scrolling', () => {
  const runtime = useRuntimeStore()
  const pane = runtime.songsArea
  const songs = Array.from(
    { length: 12 },
    (_, idx) => ({ filePath: `track-${idx}.mp3` }) as ISongInfo
  )
  pane.songListUUID = EXTERNAL_PLAYLIST_UUID
  runtime.externalPlaylist.songs = [...songs]
  pane.songInfoArr = [...songs]
  pane.selectedSongFilePath = [songs[5].filePath]
  const scrolled: number[] = []
  let api!: ReturnType<typeof useKeyboardSelection>
  const app = renderer.createApp(
    defineComponent({
      setup() {
        api = useKeyboardSelection({
          runtime,
          songsAreaState: pane,
          externalViewportHeight: ref(120),
          scrollToIndex: (index) => scrolled.push(index)
        })
        return () => null
      }
    })
  )
  app.mount({})
  try {
    runtime.focusArea = 'library'
    press('delete')
    expect(runtime.externalPlaylist.songs).toHaveLength(12)

    runtime.focusArea = 'songsArea'
    const mouse = (opts: Partial<MouseEvent> = {}) =>
      ({
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        ...opts
      }) as unknown as MouseEvent

    api.songClick(mouse(), songs[5])
    api.songClick(mouse({ shiftKey: true }), songs[8])
    expect(pane.selectedSongFilePath).toEqual([
      'track-5.mp3',
      'track-6.mp3',
      'track-7.mp3',
      'track-8.mp3'
    ])
    // Shift 回点应收缩选区到固定锚点 5..6
    api.songClick(mouse({ shiftKey: true }), songs[6])
    expect(pane.selectedSongFilePath).toEqual(['track-5.mp3', 'track-6.mp3'])

    // 连续 Shift+PageUp 应按页持续向上扩展并滚动视口
    api.songClick(mouse(), songs[10])
    press('shift+pageup')
    expect(pane.selectedSongFilePath).toEqual([
      'track-7.mp3',
      'track-8.mp3',
      'track-9.mp3',
      'track-10.mp3'
    ])
    press('shift+pageup')
    expect(pane.selectedSongFilePath).toEqual([
      'track-4.mp3',
      'track-5.mp3',
      'track-6.mp3',
      'track-7.mp3',
      'track-8.mp3',
      'track-9.mp3',
      'track-10.mp3'
    ])
    expect(scrolled).toEqual([7, 4])
  } finally {
    app.unmount()
  }
})
