import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSSRApp, h } from 'vue'
import { renderToString } from '@vue/server-renderer'
import type { ISongInfo } from 'src/types/globals'
import HorizontalBrowseDeckOverviewSection from './HorizontalBrowseDeckOverviewSection.vue'
import HorizontalBrowseWaveformOverview from './HorizontalBrowseWaveformOverview.vue'
import { loadWaveformGlobalOverviewData } from '@renderer/composables/horizontalBrowse/horizontalBrowseCompactVisualWaveform'
import { createDefaultDeckToolbarState } from '../composables/horizontalBrowse/horizontalBrowseModeShellTypes'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
vi.mock('@renderer/stores/runtime', () => ({
  useRuntimeStore: () => ({
    setting: { waveformMode: 'full', themeMode: 'dark', enablePlaybackRange: true },
    pioneerDeviceLibrary: { selectedSourceKind: undefined, selectedSourceRootPath: '' }
  })
}))
vi.mock('@renderer/composables/horizontalBrowse/horizontalBrowseCompactVisualWaveform', () => ({
  loadWaveformGlobalOverviewData: vi.fn(async () => null)
}))
vi.mock('@renderer/components/HorizontalBrowseDeckInfoCard.vue', () => ({
  default: { render: () => null }
}))
vi.mock('@renderer/components/HorizontalBrowseDeckToolbarRow.vue', () => ({
  default: { render: () => null }
}))

beforeEach(() => {
  vi.stubGlobal('window', {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    electron: {
      ipcRenderer: {
        invoke: vi.fn(async () => ({ items: [] })),
        on: vi.fn(),
        removeListener: vi.fn()
      }
    }
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const sampleSong: ISongInfo = {
  filePath: 'D:/Music/demo.mp3',
  fileName: 'demo.mp3',
  fileFormat: 'mp3',
  cover: null,
  title: 'Demo',
  artist: 'Artist',
  album: undefined,
  duration: '04:00',
  genre: undefined,
  label: undefined,
  bitrate: undefined,
  container: undefined
}

describe('SET marker preview', () => {
  it('shows markers on separate edges and preserves the loop span without playback controls', async () => {
    const html = await renderToString(
      createSSRApp({
        render: () =>
          h(HorizontalBrowseWaveformOverview, {
            preview: {
              filePath: sampleSong.filePath,
              waveformPreviewListRoot: 'D:/Music',
              duration: '04:00',
              hotCues: [{ slot: 0, sec: 60, isLoop: true, loopEndSec: 72 }],
              memoryCues: [{ sec: 60 }]
            }
          })
      })
    )
    expect(loadWaveformGlobalOverviewData).toHaveBeenCalledWith(
      sampleSong.filePath,
      'D:/Music',
      false
    )
    expect(html).toContain('<canvas')
    expect(html).toContain('hotcue-marker--top')
    expect(html).toContain('memorycue-marker--bottom')
    expect(html).toContain('left:25%;width:5%')
    expect(html).not.toContain('role="slider"')
    expect(html).not.toContain('overview-waveform__playhead')
    expect(html).not.toContain('overview-waveform__structure')
  })
})

describe('HorizontalBrowseWaveformOverview temporary cue marker', () => {
  it.each(['theme-light', 'theme-dark'])(
    'renders temporary cue marker forwarded through HorizontalBrowseDeckOverviewSection in %s',
    async (theme) => {
      const html = await renderToString(
        createSSRApp({
          render: () =>
            h('div', { class: theme }, [
              h(HorizontalBrowseDeckOverviewSection, {
                position: 'top',
                regionIds: [2],
                deck: 'top',
                deckHovered: false,
                song: sampleSong,
                beatSyncEnabled: false,
                beatSyncPending: false,
                masterActive: false,
                masterPending: false,
                masterFailed: false,
                keyHighlighted: false,
                currentSeconds: 15,
                durationSeconds: 200,
                cueSeconds: 50,
                hotCues: [],
                memoryCues: [],
                toolbarState: {
                  ...createDefaultDeckToolbarState(),
                  loopBeatLabel: '8',
                  loopActive: false,
                  loopDisabled: false
                },
                loopRange: null,
                readOnlySource: false,
                quantizeEnabled: true,
                masterTempoEnabled: false
              })
            ])
        })
      )

      expect(html).not.toContain('manual-handle')
      expect(html).toContain('overview-waveform__cue')
      expect(html).toContain('overview-waveform__cue--bottom')
      expect(html).toContain('left:25%')
    }
  )

  it('places temporary cue on the opposite edge from markerAnchor and hides it without song or valid cueSeconds', async () => {
    const topCueHtml = await renderToString(
      createSSRApp({
        render: () =>
          h(HorizontalBrowseWaveformOverview, {
            song: sampleSong,
            durationSeconds: 100,
            cueSeconds: 0,
            markerAnchor: 'bottom'
          })
      })
    )
    expect(topCueHtml).toContain('overview-waveform__cue--top')
    expect(topCueHtml).toContain('left:0%')

    const emptySongHtml = await renderToString(
      createSSRApp({
        render: () =>
          h(HorizontalBrowseWaveformOverview, {
            song: null,
            durationSeconds: 100,
            cueSeconds: 10
          })
      })
    )
    expect(emptySongHtml).not.toContain('overview-waveform__cue')

    const unsetCueHtml = await renderToString(
      createSSRApp({
        render: () =>
          h(HorizontalBrowseWaveformOverview, {
            song: sampleSong,
            durationSeconds: 100,
            cueSeconds: undefined
          })
      })
    )
    expect(unsetCueHtml).not.toContain('overview-waveform__cue')
  })
})
