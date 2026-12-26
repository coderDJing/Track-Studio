// pnpm exec vitest run src/renderer/src/composables/horizontalBrowse/useDeckCuePreview.spec.ts
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'
import { isUneditedTemplateCue } from '@shared/cueOwnership'
import { applyCueTemplate, cuePreviewSignature } from '@renderer/utils/applyCueTemplate'
import { useDeckCuePreview } from './useDeckCuePreview'
import { buildHorizontalBrowseSongSnapshot } from './horizontalBrowseShellSongs'
import { useHorizontalBrowseAudioEditSession } from './useHorizontalBrowseAudioEditSession'

vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
vi.mock('@renderer/utils/applyCueTemplate', () => ({
  applyCueTemplate: vi.fn(),
  cuePreviewSignature: vi.fn(async () => 'file-at-open')
}))
vi.mock('@renderer/stores/runtime', () => ({
  useRuntimeStore: () => ({
    horizontalBrowseDecks: { topSongListData: [], bottomSongListData: [] }
  })
}))
vi.mock('@renderer/composables/cueTemplates/useCueTemplates', async () => {
  const { BUILTIN_CUE_TEMPLATES } = await import('@shared/cueTemplates')
  return {
    useCueTemplates: () => ({
      templates: computed(() => BUILTIN_CUE_TEMPLATES),
      lastId: ref('standard'),
      defaultId: ref('standard'),
      selectTemplate: vi.fn()
    })
  }
})

function setup(editing = false) {
  const song = ref(buildHorizontalBrowseSongSnapshot('D:/Music/example.wav'))
  Object.assign(song.value, {
    bpm: 120,
    firstBeatMs: 0,
    duration: '05:20',
    hotCues: [{ slot: 0, sec: 2 }],
    memoryCues: [{ sec: 274, isLoop: true, loopEndSec: 280, comment: 'manual' }]
  })
  const duration = computed(() => 320)
  const session = useHorizontalBrowseAudioEditSession({
    song,
    sourceDurationSec: duration,
    playheadSec: ref(0),
    isPlaying: ref(false)
  })
  const shift = ref(false)
  const model = {
    isEditMode: computed(() => editing),
    topDeckVisibleDurationSeconds: duration,
    bottomDeckDurationSeconds: duration,
    topDeckVisibleCurrentSeconds: computed(() => 160.12),
    deckQuantizeEnabled: { top: true, bottom: true },
    resolveDeckMarkerPlacementSeconds: vi.fn(() => 224),
    handleDeckSectionSeekPlay: vi.fn(),
    handleDeckPlayheadSeek: vi.fn(),
    audioEdit: {
      session,
      writable: computed(() => true),
      saving: ref(false),
      saveOpen: ref(false),
      leaveOpen: ref(false),
      applyCueBatch: vi.fn(session.applyCueBatch)
    }
  }
  const preview = useDeckCuePreview(
    model,
    editing ? 'top' : 'bottom',
    song,
    () => shift.value,
    vi.fn()
  )
  return { model, preview, song, session, shift }
}

describe('deck Cue preview', () => {
  beforeEach(() => vi.clearAllMocks())

  it('orders, removes and preserves manual Drops across templates until cancellation', () => {
    const { preview, model, song } = setup()
    const original = JSON.stringify(song.value)
    preview.open()
    preview.addAtPlayhead()
    preview.addAtPlayhead()
    preview.toggleDrop(96)
    preview.toggleDrop(-1)
    preview.toggleDrop(320)
    expect(model.resolveDeckMarkerPlacementSeconds).toHaveBeenCalledWith('bottom')
    expect(preview.drops).toEqual([96, 224])
    preview.choose('memory')
    expect(preview.drops).toEqual([96, 224])
    expect(preview.result?.memoryCues.some((cue) => cue.sec === 224)).toBe(true)
    preview.toggleDrop(96)
    expect(preview.drops).toEqual([224])
    preview.close()
    expect(preview.result).toBeNull()
    expect(JSON.stringify(song.value)).toBe(original)
    expect(applyCueTemplate).not.toHaveBeenCalled()
    preview.open()
    expect(preview.drops).toEqual([])
  })

  it('auditions but never creates cues via slot keys, then submits only checked candidates', async () => {
    const { preview, model, song } = setup()
    expect(preview.previewSlot(1)).toBe(false)
    preview.open()
    preview.toggleDrop(96)
    preview.choose('minimal')
    expect(preview.previewSlot(1)).toBe(true)
    expect(model.handleDeckSectionSeekPlay).toHaveBeenCalledWith('bottom', 96)
    expect(preview.previewSlot(6)).toBe(true)
    expect(model.handleDeckSectionSeekPlay).toHaveBeenCalledTimes(1)
    expect(applyCueTemplate).not.toHaveBeenCalled()
    preview.toggleDrop(224)
    const firstDrop = preview.result!.rows.find((row) => row.slot === 1)!
    preview.toggleCue(firstDrop.id)
    await preview.apply()
    expect(applyCueTemplate).toHaveBeenCalledTimes(1)
    const [before, after, signature] = vi.mocked(applyCueTemplate).mock.calls[0]
    expect(signature).toBe('file-at-open')
    expect(before).toBe(song.value)
    expect(before.hotCues).toEqual([{ slot: 0, sec: 2 }])
    expect(after.hotCues.map((cue) => cue.slot)).toEqual([0, 2])
    expect(after.memoryCues[0]).toMatchObject({ sec: 274, loopEndSec: 280, comment: 'manual' })
    expect(preview.opened).toBe(false)
  })

  it('does not submit an unverified preview or redirect a pending check to a new file', async () => {
    const { preview, song } = setup()
    vi.mocked(cuePreviewSignature).mockRejectedValueOnce(new Error('gone'))
    preview.open()
    preview.toggleDrop(96)
    await preview.apply()
    expect(preview.error).toBe('deckCues.changed')
    expect(applyCueTemplate).not.toHaveBeenCalled()
    preview.close()
    preview.open()
    preview.toggleDrop(96)
    const pending = preview.apply()
    song.value.filePath = 'D:/Music/replacement.wav'
    await pending
    expect(preview.opened).toBe(false)
    expect(applyCueTemplate).not.toHaveBeenCalled()
  })

  it('previews the edit session, tags only new cues and commits the whole group as one edit', async () => {
    const { preview, session, model } = setup(true)
    session.setHotCue(1, 12)
    preview.open()
    preview.addAtPlayhead()
    expect(preview.drops).toEqual([160])
    expect(session.hotCues.value).toHaveLength(2)
    expect(preview.result!.rows.find((row) => row.slot === 1)?.reason).toBe('occupied')
    await preview.apply()
    expect(model.audioEdit.applyCueBatch).toHaveBeenCalledTimes(1)
    expect(cuePreviewSignature).not.toHaveBeenCalled()
    expect(applyCueTemplate).not.toHaveBeenCalled()
    expect(session.hotCues.value.filter(isUneditedTemplateCue).length).toBeGreaterThan(0)
    expect(session.undo()).toBe(true)
    expect(session.hotCues.value).toEqual([
      { slot: 0, sec: 2 },
      { slot: 1, sec: 12 }
    ])
  })

  it('rejects writes during shift or after navigation and never redirects a failed write', async () => {
    const { preview, song, shift } = setup(true)
    preview.open()
    shift.value = true
    expect(preview.opened).toBe(false)
    shift.value = false
    preview.open()
    song.value.setItemId = 'another-instance'
    await preview.apply()
    expect(preview.opened).toBe(false)
    song.value.externalSourceKind = 'usb'
    preview.open()
    expect(preview.blocked).toBe('deckCues.external')
    expect(preview.opened).toBe(false)
    const dual = setup()
    dual.preview.open()
    dual.preview.toggleDrop(96)
    vi.mocked(applyCueTemplate).mockRejectedValueOnce(new Error('changed on disk'))
    const writing = dual.preview.apply()
    await dual.preview.apply()
    await writing
    expect(dual.preview.error).toBe('deckCues.writeFailed')
    expect(dual.preview.opened).toBe(true)
    dual.song.value.filePath = 'other.wav'
    expect(dual.preview.opened).toBe(false)
    await dual.preview.apply()
    expect(applyCueTemplate).toHaveBeenCalledTimes(1)
  })
})
