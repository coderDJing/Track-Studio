// Run: pnpm exec vitest run src/renderer/src/components/SongListTagPanel.spec.ts
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { h, reactive, shallowRef } from 'vue'
import { flush, HostNode, nodes, renderer, text } from '../../../../tests/vueHost'
import SongListTagPanel from './SongListTagPanel.vue'
import {
  playerTagCatalog,
  playerTagGroups,
  tagPanelOpen,
  tagRevision
} from '@renderer/composables/playerTags'
import type { PlayerTagSelection } from '@shared/playerTags'
import type { ISongInfo } from 'src/types/globals'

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
vi.mock('@renderer/pages/modules/songsArea/SongListViewport.vue', () => ({
  default: { template: '<div><slot /></div>' }
}))
vi.mock('./bubbleBoxTrigger.vue', () => ({ default: { template: '<span><slot /></span>' } }))
vi.mock('./CommentTagImportDialog.vue', () => ({ default: {} }))

beforeEach(() => {
  vi.stubGlobal('Document', class {})
  vi.stubGlobal('ShadowRoot', class {})
})

afterEach(() => {
  tagPanelOpen.value = false
  playerTagCatalog.value = []
  playerTagGroups.value = []
  tagRevision.value = 0
  pane.selectedSongFilePath = ['a']
  vi.unstubAllGlobals()
})

it('creates a local pinned tag without selected tracks and retains the draft on failure', async () => {
  const tag = { id: 'new-tag', name: 'Deep House', key: '', pinned: true }
  let finishSave!: () => void
  const invoke = vi
    .fn()
    .mockResolvedValueOnce({ tags: [], tracks: [] })
    .mockRejectedValueOnce(new Error('Could not save'))
    .mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishSave = resolve
        })
    )
    .mockResolvedValueOnce({ tags: [tag], groups: [] })
    .mockResolvedValueOnce({ tags: [tag], tracks: [] })
  vi.stubGlobal('window', {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    electron: { ipcRenderer: { invoke } }
  })
  tagPanelOpen.value = true
  pane.selectedSongFilePath = []
  const root = new HostNode('root')
  const app = renderer.createApp(SongListTagPanel)
  app.mount(root)
  try {
    await flush()
    const input = nodes(root).find((node) => node.type === 'input' && node.props.type === 'text')
    const update = input?.props['onUpdate:modelValue']
    const submit = nodes(root).find((node) => node.type === 'form')?.props.onSubmit
    if (typeof update !== 'function' || typeof submit !== 'function') {
      throw new Error('Missing quick tag form')
    }

    update('  Deep House  ')
    submit(new Event('submit'))
    await flush()
    expect(text(root)).toContain('Could not save')
    expect(input?.value).toBe('  Deep House  ')

    submit(new Event('submit'))
    submit(new Event('submit'))
    expect(invoke.mock.calls).toEqual([
      ['song:my-tags-selection', []],
      ['song:my-tags-edit', { kind: 'add', name: 'Deep House' }],
      ['song:my-tags-edit', { kind: 'add', name: 'Deep House' }]
    ])
    finishSave()
    await flush()
    expect(input?.value).toBe('')
    expect(text(root)).toContain('Deep House')
    expect(text(root)).not.toContain('Could not save')
    expect(invoke).toHaveBeenLastCalledWith('song:my-tags-selection', [])
  } finally {
    app.unmount()
  }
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
    expect(nodes(root).find((n) => n.props.type === 'checkbox')?.props.checked).toBe(true)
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
    expect(nodes(root).find((n) => n.props.type === 'checkbox')?.props.checked).toBe(false)
  } finally {
    app.unmount()
  }
})

it('loads tags for a displayed player track without treating it as a keyboard selection', async () => {
  const filePath = 'D:/Music/Playing.mp3'
  const playerSong = shallowRef<ISongInfo>({
    filePath,
    fileName: 'Playing.mp3',
    title: 'Playing track',
    artist: 'Playing artist',
    fileFormat: 'MP3',
    duration: '3:00',
    cover: null,
    album: undefined,
    genre: undefined,
    label: undefined,
    bitrate: undefined,
    container: undefined
  })
  const tag = { id: 'tag', name: 'House', key: 'H', pinned: true }
  const invoke = vi.fn().mockResolvedValue({
    tags: [tag],
    tracks: [{ filePath, hash: 'playing-hash', selected: ['tag'] }]
  })
  const events = new EventTarget()
  vi.stubGlobal('window', {
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    electron: { ipcRenderer: { invoke } }
  })
  vi.stubGlobal('Element', HostNode)
  vi.stubGlobal('document', { querySelector: () => null })
  tagPanelOpen.value = true
  pane.selectedSongFilePath = []
  const root = new HostNode('root')
  const app = renderer.createApp({
    render: () => h(SongListTagPanel, { playerSong: playerSong.value })
  })
  app.mount(root)
  try {
    await flush()
    expect(text(root)).toContain('Playing track')
    expect(invoke).toHaveBeenLastCalledWith('song:my-tags-selection', [filePath])
    const checkbox = nodes(root).find((node) => node.props.type === 'checkbox')
    expect(checkbox?.props.checked).toBe(true)
    events.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyH' }))
    expect(invoke).toHaveBeenCalledTimes(1)

    const change = checkbox?.props.onChange
    if (typeof change !== 'function') throw new Error('Missing tag checkbox action')
    change({ currentTarget: { checked: false } })
    await flush()
    expect(invoke).toHaveBeenLastCalledWith(
      'song:my-tags-set',
      [{ filePath, hash: 'playing-hash' }],
      'tag',
      false
    )

    invoke.mockResolvedValueOnce({ tags: [tag], tracks: [] })
    playerSong.value = { ...playerSong.value, filePath: 'frkb-preview://qqmusic/track' }
    await flush()
    expect(invoke).toHaveBeenLastCalledWith('song:my-tags-selection', [])
    expect(text(root)).toContain('Playing track')
    expect(text(root)).toContain('myTags.localAudioNeeded')
    expect(checkbox?.props.disabled).toBe(true)
  } finally {
    app.unmount()
  }
})
