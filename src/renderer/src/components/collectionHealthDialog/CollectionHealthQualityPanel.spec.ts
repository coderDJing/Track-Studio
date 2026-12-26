// pnpm exec vitest run src/renderer/src/components/collectionHealthDialog/CollectionHealthQualityPanel.spec.ts
import { createSSRApp, h } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { afterEach, expect, it, vi } from 'vitest'
import { i18n, setLocale } from '@renderer/i18n'
import type {
  CollectionHealthCheckResult,
  CollectionHealthQuality,
  CollectionHealthTrackHit
} from '@shared/collectionHealth'
import CollectionHealthQualityPanel from './CollectionHealthQualityPanel.vue'
import { canIgnoreQuality, qualityResults } from './qualityResults'

vi.mock('@renderer/utils/audioQualityActions', () => ({ detectAudioQualityForFile: vi.fn() }))

const track = (name: string, quality?: CollectionHealthQuality): CollectionHealthTrackHit => ({
  kind: 'track',
  fileName: name,
  filePath: '/music/' + name,
  songListUuid: 'demo',
  songListName: 'House',
  songListPath: 'Demo / House',
  listRoot: '/music',
  quality,
  qualityFailed: !quality
})
const suspicious = track('mix.flac', {
  overall: 'suspicious',
  cutoffHz: 15800,
  checks: [
    { kind: 'fake24Bit', verdict: 'fail', messageCode: 'bitDepthLikelyPadded' },
    { kind: 'fakeLossless', verdict: 'fail', messageCode: 'losslessLikelyTranscode' },
    { kind: 'fakeHiRes', verdict: 'inconclusive', messageCode: 'hiResHardToTell' }
  ]
})
const inconclusive = track('intro.wav', {
  overall: 'inconclusive',
  cutoffHz: null,
  checks: [{ kind: 'fakeLossless', verdict: 'inconclusive', messageCode: 'losslessHardToTell' }]
})
const normal = track('ok.flac', {
  overall: 'looksOk',
  cutoffHz: null,
  checks: [{ kind: 'fakeLossless', verdict: 'pass', messageCode: 'losslessLooksOk' }]
})
const failed = track('failed.mp3')
const ignored = track('ignored.flac', suspicious.quality)
const sample: CollectionHealthCheckResult = {
  status: 'ready',
  hitCount: 2,
  ignoredCount: 1,
  trackHits: [suspicious, inconclusive, normal, failed],
  ignoredTracks: [ignored],
  failed: 1,
  albumGroups: [],
  duplicateGroups: [],
  total: 10,
  done: 5
}

async function render(result: CollectionHealthCheckResult, theme: 'theme-dark' | 'theme-light') {
  const app = createSSRApp({
    render: () =>
      h('div', { class: theme }, [h(CollectionHealthQualityPanel, { result, busy: false })])
  })
  app.use(i18n)
  return renderToString(app)
}
afterEach(() => setLocale('zh-CN'))

it('counts each outcome once and filters suspicious tracks by failed checks only', () => {
  const { rows, byKind } = qualityResults(sample)
  expect(rows.suspicious).toEqual([suspicious])
  expect(rows.inconclusive).toEqual([inconclusive])
  expect(rows.looksOk).toEqual([normal])
  expect(rows.failed).toEqual([failed])
  expect(rows.ignored).toEqual([ignored])
  expect(byKind.get('fake24Bit')).toEqual([suspicious])
  expect(byKind.get('fakeLossless')).toEqual([suspicious])
  expect(byKind.get('fakeHiRes')).toEqual([])
  expect(rows.all.filter(canIgnoreQuality)).toEqual([suspicious, inconclusive])
})

it('renders only a page of large scan results and explains results in Chinese', async () => {
  const more = Array.from({ length: 5000 }, (_, i) => track(i + '.flac', normal.quality))
  const html = await render(
    {
      ...sample,
      total: 5010,
      done: 5005,
      trackHits: [...sample.trackHits, ...more]
    },
    'theme-light'
  )
  expect(html).toContain('检测剩余 6 首')
  expect(html).toContain('假 24 位 · 假无损')
  expect(html).toContain('约 15.8 kHz 开始衰减')
  expect(html).toContain('下一页')
  expect(html).not.toContain('ignored.flac')
  expect(html).not.toContain('4999.flac')
  expect(html).not.toContain(' title="')
  expect(html.match(/class="track-name"/g)).toHaveLength(40)
})

it('uses the English labels for a retry and a completed full-library check', async () => {
  setLocale('en-US')
  const html = await render({ ...sample, total: 5 }, 'theme-dark')
  expect(html).toContain('Retry failed checks (1)')
  expect(html).toContain('Rolloff near 15.8 kHz')
  const ready = await render(
    {
      ...sample,
      total: 4,
      done: 4,
      failed: 0,
      trackHits: [normal, inconclusive, suspicious]
    },
    'theme-dark'
  )
  expect(ready).toContain('Recheck all tracks')
  expect(ready).not.toContain('collectionHealth.quality.')
})
