// Run: pnpm exec vitest run src/renderer/src/components/SongListSidePanel.spec.ts
import { computed, reactive } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { showTagPanel } from '@renderer/composables/playerTags'
import { icloudListPresentation } from '@renderer/utils/icloudListPresentation'
import {
  CURRENT_SONG_ENERGY_ALGORITHM_VERSION,
  CURRENT_SONG_ENERGY_MODEL
} from '@shared/songEnergy'
import type { ISongInfo } from 'src/types/globals'
import { flush, HostNode, nodes, renderer, text } from '../../../../tests/vueHost'
import SongListSidePanel from './SongListSidePanel.vue'

const localTrack: ISongInfo = {
  filePath: 'D:\\Music\\Track.mp3',
  fileName: 'Track.mp3',
  title: 'First track',
  artist: 'Artist',
  fileFormat: 'MP3',
  container: 'MPEG',
  bitrate: 320_000,
  duration: '3:00',
  cover: null,
  album: 'Hidden album',
  genre: 'House',
  label: 'Example Records',
  addedAtMs: new Date(2026, 10, 27, 9, 30, 0).getTime(),
  energyScore: 73,
  energyAnalysis: {
    version: CURRENT_SONG_ENERGY_ALGORITHM_VERSION,
    model: CURRENT_SONG_ENERGY_MODEL,
    sustainedScore: 73,
    averageScore: 64,
    medianScore: 67,
    peakScore: 86,
    rangeScore: 51,
    confidence: 92,
    patchCount: 16,
    dancefloorScore: 82,
    grooveScore: 0,
    dropScore: 77
  },
  comment: 'Intro starts at 0:32\nTry with the next track'
}
const djTrack: ISongInfo = {
  ...localTrack,
  filePath: '/Volumes/USB/Second.wav',
  fileName: 'Second.wav',
  title: 'Second track',
  mixtapeItemId: 'usb-row-1',
  externalSourceKind: 'usb',
  fileFormat: 'WAV',
  container: 'WAVE',
  bitrate: 1411,
  energyScore: undefined,
  energyAnalysis: undefined
}
const panes = reactive([
  { selectedSongFilePath: [localTrack.filePath], songInfoArr: [localTrack] },
  { selectedSongFilePath: ['usb-row-1'], songInfoArr: [djTrack] }
])
const view = reactive({ active: 0 })
vi.mock('@renderer/stores/runtime', () => ({
  useRuntimeStore: () => reactive({ songsArea: computed(() => panes[view.active]) })
}))
vi.mock('@renderer/stores/savedSongFilters', () => ({
  getSavedFilterTrackKey: (song: ISongInfo) => song.mixtapeItemId || song.filePath
}))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
vi.mock('@renderer/pages/modules/songsArea/SongListViewport.vue', () => ({
  default: { template: '<div><slot /></div>' }
}))
vi.mock('./SongListTagPanel.vue', () => ({ default: { template: '<div />' } }))
vi.mock('./bubbleBoxTrigger.vue', () => ({ default: { template: '<button><slot /></button>' } }))

afterEach(() => {
  showTagPanel(false)
  icloudListPresentation.value = null
  view.active = 0
  panes[1].selectedSongFilePath = ['usb-row-1']
})

const infoToggle = (root: HostNode) =>
  nodes(root).find((node) => node.props['aria-controls'] === 'song-list-track-info')

it('opens energy independently and displays available scores only for the selected track', async () => {
  const root = new HostNode('root')
  const app = renderer.createApp(SongListSidePanel)
  app.mount(root)
  try {
    const info = infoToggle(root)
    const energy = nodes(root).find((node) => node.props['aria-controls'] === 'song-list-energy')
    const showInfo = info?.props.onClick
    const showEnergy = energy?.props.onClick
    if (typeof showInfo !== 'function' || typeof showEnergy !== 'function') {
      throw new Error('Missing sidebar toggles')
    }
    showInfo()
    await flush()
    showEnergy()
    await flush()
    expect(info?.props['aria-expanded']).toBe(false)
    expect(energy?.props['aria-expanded']).toBe(true)
    const scores = nodes(root)
      .filter((node) => node.type === 'dd')
      .map(text)
    expect(scores).toEqual(expect.arrayContaining(['73', '82', '0', '77']))
    expect(text(root)).not.toContain('columns.danceability')

    view.active = 1
    await flush()
    expect(text(root)).toContain('tracks.energyPanelUnavailable')
    expect(nodes(root).filter((node) => node.type === 'dd')).toHaveLength(0)

    showEnergy()
    await flush()
    expect(energy?.props['aria-expanded']).toBe(false)
  } finally {
    app.unmount()
  }
})

it('follows the active pane, clears the details on multi-select, and yields to My Tags', async () => {
  const root = new HostNode('root')
  const app = renderer.createApp(SongListSidePanel)
  app.mount(root)
  try {
    expect(infoToggle(root)?.props['aria-expanded']).toBe(false)
    expect(text(root)).not.toContain('320 kbps')
    const toggle = infoToggle(root)?.props.onClick
    if (typeof toggle !== 'function') throw new Error('Missing track info button')
    toggle()
    await flush()
    expect(text(root)).toContain('First track')
    expect(text(root)).toContain('320 kbps')
    expect(text(root)).toContain('Example Records')
    expect(text(root)).toContain('House')
    expect(text(root)).toContain('2026-11-27 09:30:00')
    expect(text(root)).toContain('Intro starts at 0:32\nTry with the next track')
    expect(text(root)).not.toContain('Hidden album')

    view.active = 1
    await flush()
    expect(text(root)).toContain('Second.wav')
    expect(text(root)).toContain('1411 kbps')
    expect(text(root)).not.toContain('First track')

    panes[1].selectedSongFilePath.push('usb-row-2')
    await flush()
    expect(text(root)).toContain('tracks.trackInfoMultiple')
    expect(text(root)).not.toContain('Second.wav')

    showTagPanel(true)
    await flush()
    expect(infoToggle(root)?.props['aria-expanded']).toBe(false)
    expect(text(root)).toContain('myTags.title')
  } finally {
    app.unmount()
  }
})

it('uses the iCloud list selection even when a local pane still has a selected track', async () => {
  const cloudTrack: ISongInfo = {
    ...localTrack,
    filePath: 'icloud-song:Folder/Cloud.flac',
    fileName: 'Cloud.flac',
    title: 'Cloud track',
    fileFormat: 'FLAC',
    bitrate: undefined,
    icloudOrigin: { relativePath: 'Folder/Cloud.flac', rootToken: 'root', key: 'cloud' }
  }
  icloudListPresentation.value = {
    songs: [cloudTrack],
    selected: [cloudTrack.filePath],
    total: 1,
    page: false
  }
  const root = new HostNode('root')
  const app = renderer.createApp(SongListSidePanel, { icloud: true })
  app.mount(root)
  try {
    const toggle = infoToggle(root)?.props.onClick
    if (typeof toggle !== 'function') throw new Error('Missing track info button')
    toggle()
    await flush()
    expect(text(root)).toContain('Folder/Cloud.flac')
    expect(text(root)).not.toContain('icloud-song:')
    expect(text(root)).not.toContain('First track')
  } finally {
    app.unmount()
  }
})
