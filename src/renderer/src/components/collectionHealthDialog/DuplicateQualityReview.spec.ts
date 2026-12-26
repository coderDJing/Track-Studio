// pnpm exec vitest run src/renderer/src/components/collectionHealthDialog/DuplicateQualityReview.spec.ts
import { createSSRApp, h, type VNode } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { afterEach, expect, it, vi } from 'vitest'
import { i18n, setLocale } from '@renderer/i18n'
import type {
  CollectionHealthDuplicateTrack,
  CollectionHealthQuality
} from '@shared/collectionHealth'
import type { CuePreview } from '@shared/duplicateCueMerge'
import { readyForBatch } from './useDuplicateCueReview'
import DuplicateCueReview from './DuplicateCueReview.vue'
import CollectionHealthDuplicatePanel from './CollectionHealthDuplicatePanel.vue'

vi.mock('@renderer/components/confirmDialog', () => ({ default: vi.fn() }))
vi.mock('@renderer/stores/runtime', () => ({ useRuntimeStore: () => ({}) }))
vi.mock('@renderer/utils/audioQualityActions', () => ({ detectAudioQualityForFile: vi.fn() }))
vi.mock('./DuplicateCueWaveLane.vue', () => ({ default: { render: () => null } }))

const file = (
  fileName: string,
  quality?: CollectionHealthQuality
): CollectionHealthDuplicateTrack => ({
  listRoot: '/music',
  filePath: '/music/' + fileName,
  fileName,
  bitrate: 320,
  size: 100,
  songListName: 'House',
  songListUuid: '1',
  songListPath: 'House',
  cues: { hotCues: [], memoryCues: [] },
  quality
})
const suspected = file('copy.flac', {
  overall: 'suspicious',
  cutoffHz: 15500,
  checks: [{ kind: 'fakeLossless', verdict: 'fail', messageCode: 'losslessLikelyTranscode' }]
})
const clean = file('original.mp3', {
  overall: 'looksOk',
  cutoffHz: 20100,
  checks: [{ kind: 'fakeHighBitrate', verdict: 'pass', messageCode: 'lossyLooksOk' }]
})
async function render(node: VNode) {
  const app = createSSRApp({ render: () => node })
  app.use(i18n)
  const html = await renderToString(app)
  expect(html).not.toContain(' title="')
  return html
}
function panel(tracks: CollectionHealthDuplicateTrack[], keepers = new Map<string, string>()) {
  return render(
    h(CollectionHealthDuplicatePanel, {
      groups: [
        {
          kind: 'duplicateGroup',
          groupId: 'g',
          tracks,
          confidence: 'sure',
          durationSpreadSeconds: 0
        }
      ],
      keepers,
      qualityRunning: false,
      busy: false,
      heldPaths: [],
      ignored: []
    })
  )
}
afterEach(() => setLocale('zh-CN'))

it('uses the measured recommendation without reordering rows or overriding a manual choice', async () => {
  const html = await panel([suspected, clean])
  expect(html).toContain('疑似假无损')
  expect(html.indexOf('copy.flac')).toBeLessThan(html.indexOf('original.mp3'))
  expect(html.split('class="duplicate-track keeper')[1]).toContain('original.mp3')
  expect(html.split('class="duplicate-track keeper')[1]).not.toContain('copy.flac')
  const manual = await panel([suspected, clean], new Map([['g', suspected.filePath]]))
  expect(manual).toContain('已手选保留项')
  expect(manual.split('class="duplicate-track keeper')[1]).toContain('copy.flac')
})
it('withholds incomplete groups from automatic jobs until a keeper is chosen', async () => {
  const html = await panel([file('new.flac'), clean])
  expect(html).toContain('请选择保留文件')
  expect(html).not.toContain('class="duplicate-track keeper')
  expect(html).toContain('合并确定项（0 组）')
  expect(html).toContain('检测本组音质')
})
const shifted: CuePreview = {
  groupId: 'g',
  token: 'token',
  aligned: true,
  members: [
    file('kept.flac'),
    {
      ...file('old.mp3'),
      shiftMs: 126,
      timeBasisSec: 0.05,
      originalCues: { hotCues: [{ slot: 0, sec: 1.05 }], memoryCues: [] },
      cues: { hotCues: [{ slot: 0, sec: 1.126 }], memoryCues: [] }
    }
  ]
}
function review(group: CuePreview, batch = false) {
  return render(
    h(DuplicateCueReview, {
      review: { requestId: 1, batch, groups: [group], unavailable: [] },
      busy: false,
      progress: ''
    })
  )
}
it('holds a shifted group even without conflicts and shows the mapped position before merging', async () => {
  expect(readyForBatch(shifted)).toBe(false)
  expect(await review(shifted, true)).toContain('1 组需要平移 Cue')
  const html = await review(shifted)
  expect(html).toContain('迁入时延后 126 ms')
  expect(html).toContain('对齐 Cue 并合并')
  expect(html).toContain('原位 0:01.000 → 对齐后 0:01.126')
  expect(html).not.toContain('01.050')
  setLocale('en-US')
  expect(await review(shifted)).toContain('Move cues 126 ms later')
})
it('explains why the original cues cannot move instead of offering an alignment', async () => {
  const blocked: CuePreview = {
    ...shifted,
    aligned: false,
    members: [file('new.flac'), { ...file('old.mp3'), alignmentError: 'outOfRange' }]
  }
  expect(readyForBatch(blocked)).toBe(false)
  const html = await review(blocked)
  expect(html).toContain('平移后点位越界')
  expect(html).not.toContain('对齐 Cue 并合并')
})
