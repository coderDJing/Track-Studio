// pnpm exec vitest run src/renderer/src/components/cueTemplates/CueTemplateEditor.spec.ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSSRApp, h } from 'vue'
import { renderToString, type SSRContext } from '@vue/server-renderer'
import { createPinia } from 'pinia'
import type { ISongInfo } from 'src/types/globals'
import type { ResolvedSongStructureSection } from '@shared/songStructureTimeline'
import { i18n } from '@renderer/i18n'
import CueTemplateEditor from './CueTemplateEditor.vue'

vi.mock('@renderer/composables/horizontalBrowse/horizontalBrowseCompactVisualWaveform', () => ({
  loadWaveformGlobalOverviewData: vi.fn(async () => null)
}))

const song: ISongInfo = {
  filePath: 'preview.wav',
  fileName: 'preview.wav',
  fileFormat: 'wav',
  cover: null,
  title: 'Preview',
  artist: undefined,
  album: undefined,
  duration: '05:00',
  genre: undefined,
  label: undefined,
  bitrate: undefined,
  container: undefined,
  bpm: 128,
  firstBeatMs: 0,
  downbeatBeatOffset: 0,
  hotCues: [{ slot: 3, sec: 1, comment: 'Preserve this' }]
}
const sections: ResolvedSongStructureSection[] = [
  {
    key: '1',
    name: 'DROP 1',
    kind: 'drop',
    startSec: 90,
    endSec: 135,
    fillStartSec: null,
    confidence: 1
  },
  {
    key: '2',
    name: 'DROP 2',
    kind: 'lift',
    startSec: 135,
    endSec: 180,
    fillStartSec: null,
    confidence: 1
  }
]
const setItem = vi.fn()
const invoke = vi.fn()
beforeEach(() => {
  vi.stubGlobal('window', {
    localStorage: { getItem: () => null, setItem },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    electron: { ipcRenderer: { invoke } }
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

async function render(templateId: string, drops?: number[]) {
  const context: SSRContext = {}
  const app = createSSRApp({
    render: () =>
      h(CueTemplateEditor, { songs: [song], templateId, sections, durationSec: 300, drops })
  })
  app.use(createPinia())
  app.use(i18n)
  app.directive('dialog-drag', {})
  await renderToString(app, context)
  return context.teleports?.body ?? ''
}

describe('Cue template preview', () => {
  it('uses only proposed points while keeping the existing track and section rail intact', async () => {
    const original = structuredClone({ song, sections })
    const html = await render('standard')
    expect(html).toContain('DROP 1')
    expect(html).toContain('DROP 2')
    expect(html).toContain('1 个 Drop')
    expect(html).toContain('1:30.000')
    expect(html).toContain('4:00.000')
    expect(html).toContain('已使用备用参照')
    expect(html).not.toContain('Preserve this')
    expect({ song, sections }).toEqual(original)
    expect(invoke).not.toHaveBeenCalled()
    expect(setItem).not.toHaveBeenCalled()
  })

  it('honors explicit manual drops and opens the Memory tab for memory-only templates', async () => {
    const html = await render('memory', [90, 201])
    expect(html).toContain('2 个 Drop')
    expect(html).toContain('添加 Memory Cue 规则')
    expect(html).toContain('每个')
    expect(html).toContain('2 个点位')
    expect(setItem).not.toHaveBeenCalled()
  })
})
