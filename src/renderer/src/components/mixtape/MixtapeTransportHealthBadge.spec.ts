import { describe, expect, it, vi } from 'vitest'
import { createSSRApp, defineComponent, h, ref } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { createI18n } from 'vue-i18n'
import zhCN from '../../i18n/locales/zh-CN/index'
import MixtapeTransportHealthBadge from './MixtapeTransportHealthBadge.vue'
import type { MixtapeTrack } from '../../composables/mixtape/types'
import type { MixtapeSampleClip } from '@shared/mixtapeSampleClips'

vi.mock('../bubbleBoxTrigger.vue', () => ({
  default: defineComponent({
    props: {
      tag: { type: String, default: 'button' },
      wrapperTag: { type: String, default: 'span' },
      title: { type: String, default: '' }
    },
    setup: (props, context) => () =>
      h(
        props.tag || 'button',
        { ...context.attrs, 'data-tip': props.title },
        context.slots.default?.()
      )
  })
}))

function makeTrack(
  id: string,
  mixOrder: number,
  overrides: Partial<MixtapeTrack> = {}
): MixtapeTrack {
  return {
    id,
    mixOrder,
    filePath: `D:/music/${id}.flac`,
    originPath: `D:/music/${id}.flac`,
    title: id,
    artist: 'DJ Test',
    duration: '01:00',
    ...overrides
  }
}

async function renderBadge(input: {
  tracks: MixtapeTrack[]
  starts: number[]
  clips?: MixtapeSampleClip[]
}) {
  const layoutItems = input.tracks.map((track, idx) => ({
    track,
    laneIndex: idx % 2,
    startSec: input.starts[idx] ?? 0,
    startX: 0,
    width: 100
  }))
  const mix = {
    mixtapePlaylistId: ref('pl-1'),
    tracks: ref(input.tracks),
    laneTracks: ref([layoutItems]),
    sampleClips: { clips: ref(input.clips ?? []) },
    mixtapeMixMode: ref('eq'),
    resolveTrackDurationSeconds: () => 60,
    resolveTrackSourceDurationSeconds: () => 60,
    resolveTrackTitle: (track: MixtapeTrack) => track.title,
    suspendFollowPlayhead: vi.fn(),
    transitionAudio: { seek: vi.fn() },
    locateTrackOnTimeline: vi.fn(),
    arrangementSelection: ref(new Set<string>()),
    startTransportFrom: vi.fn()
  }
  const pageUi = {
    reviews: { ready: ref(true), has: () => false }
  }
  const studio = {
    studioRows: ref([]),
    selectStudioTransition: vi.fn(),
    selectStudioPanel: vi.fn()
  }
  const i18n = createI18n({
    legacy: false,
    locale: 'zh-CN',
    messages: { 'zh-CN': zhCN as never }
  })
  const app = createSSRApp({
    render: () =>
      h(MixtapeTransportHealthBadge, {
        mix: mix as never,
        pageUi: pageUi as never,
        studio: studio as never
      })
  })
  app.use(i18n)
  return renderToString(app)
}

describe('MixtapeTransportHealthBadge', () => {
  it('renders healthy ok state when tracks overlap or are bridged by a voiceover clip', async () => {
    const tracks = [makeTrack('a', 1), makeTrack('b', 2)]
    const bridgedHtml = await renderBadge({
      tracks,
      starts: [0, 70],
      clips: [
        {
          id: 'vo-1',
          trackId: '',
          kind: 'full',
          gainDb: 0,
          laneIndex: 3,
          startSec: 59,
          sourceStartSec: 0,
          sourceEndSec: 13,
          fadeInSec: 0.2,
          fadeOutSec: 0.2,
          externalSource: { filePath: 'D:/voice/vo.wav', label: 'VO', durationSec: 13 }
        }
      ]
    })
    expect(bridgedHtml).toContain('data-transport-health="ok"')
    expect(bridgedHtml).toContain('is-ok')
    expect(bridgedHtml).toContain('✓')
  })

  it('renders warning and error states when uncovered gaps or missing files exist', async () => {
    const warnHtml = await renderBadge({
      tracks: [makeTrack('a', 1), makeTrack('b', 2)],
      starts: [0, 70]
    })
    expect(warnHtml).toContain('data-transport-health="issues"')
    expect(warnHtml).toContain('is-warn')
    expect(warnHtml).toContain('>1<')

    const errHtml = await renderBadge({
      tracks: [makeTrack('a', 1, { fileMissing: true }), makeTrack('b', 2)],
      starts: [0, 50]
    })
    expect(errHtml).toContain('data-transport-health="issues"')
    expect(errHtml).toContain('is-error')
  })
})
