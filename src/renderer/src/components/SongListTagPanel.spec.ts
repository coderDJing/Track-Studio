// Run: pnpm exec vitest run src/renderer/src/components/SongListTagPanel.spec.ts
import { afterEach, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { flush, HostNode, nodes, renderer, text } from '../../../../tests/vueHost'
import SongListTagPanel from './SongListTagPanel.vue'
import { playerTagCatalog, tagPanelOpen } from '@renderer/composables/playerTags'
import type { PlayerTagSelection } from '@shared/playerTags'

const pane = reactive({
  selectedSongFilePath: ['a'],
  songInfoArr: [
    { filePath: 'a', title: 'first' },
    { filePath: 'b', title: 'second' }
  ]
})
vi.mock('@renderer/stores/runtime', () => ({
  useRuntimeStore: () => ({
    songsAreaPanels: { panes: { single: pane } },
    focusArea: 'songsArea',
    hotkeysScopesHeap: ['windowGlobal']
  })
}))
vi.mock('@renderer/stores/savedSongFilters', () => ({
  getSavedFilterTrackKey: (song: { filePath: string }) => song.filePath
}))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
vi.mock('./bubbleBoxTrigger.vue', () => ({ default: { template: '<span><slot /></span>' } }))
vi.mock('./CommentTagImportDialog.vue', () => ({ default: {} }))

afterEach(() => {
  tagPanelOpen.value = false
  playerTagCatalog.value = []
  vi.unstubAllGlobals()
})

it('keeps the current selection after a late load, retries failed reads, and ignores tag keys behind dialogs', async () => {
  const events = new EventTarget()
  const invoke = vi.fn()
  vi.stubGlobal('window', {
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    electron: { ipcRenderer: { invoke } }
  })
  vi.stubGlobal('Element', HostNode)
  let modalOpen = true
  vi.stubGlobal('document', { querySelector: () => (modalOpen ? {} : null) })
  let finishFirst!: (value: PlayerTagSelection) => void
  const tag = { id: 'tag', name: 'House', category: 'Genre', key: 'H', pinned: true }
  invoke
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishFirst = resolve
        })
    )
    .mockRejectedValueOnce(new Error('failed reading b'))
    .mockResolvedValueOnce({
      tags: [tag],
      tracks: [{ filePath: 'b', hash: 'b-hash', selected: ['tag'] }]
    })
  tagPanelOpen.value = true
  const root = new HostNode('root')
  const app = renderer.createApp(SongListTagPanel)
  app.mount(root)
  try {
    expect(text(root)).toContain('common.loading')
    expect(text(root)).not.toContain('myTags.noPinned')
    pane.selectedSongFilePath = ['b']
    await flush()
    expect(text(root)).toContain('failed reading b')
    finishFirst({ tags: [], tracks: [] })
    await flush()
    expect(text(root)).toContain('failed reading b')
    const retry = nodes(root).find((n) => n.type === 'button' && text(n) === 'common.retry')?.props
      .onClick
    if (typeof retry !== 'function') throw new Error('Missing retry action')
    retry()
    await flush()
    expect(invoke).toHaveBeenLastCalledWith('song:my-tags-selection', ['b'])
    expect(nodes(root).find((n) => n.type === 'input')?.props.checked).toBe(true)
    events.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyH' }))
    expect(invoke).toHaveBeenCalledTimes(3)
    modalOpen = false
    invoke.mockResolvedValueOnce({
      tags: [tag],
      tracks: [{ filePath: 'b', hash: 'b-hash', selected: [] }]
    })
    events.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyH' }))
    await flush()
    expect(invoke).toHaveBeenLastCalledWith(
      'song:my-tags-set',
      [{ filePath: 'b', hash: 'b-hash' }],
      'tag',
      undefined
    )
    expect(nodes(root).find((n) => n.type === 'input')?.props.checked).toBe(false)
  } finally {
    app.unmount()
  }
})
