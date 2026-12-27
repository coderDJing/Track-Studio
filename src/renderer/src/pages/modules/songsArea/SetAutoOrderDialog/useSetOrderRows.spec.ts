// Run: pnpm exec vitest run src/renderer/src/pages/modules/songsArea/SetAutoOrderDialog/useSetOrderRows.spec.ts
import { afterEach, describe, expect, it, vi } from 'vitest'
import { computed, nextTick, ref, shallowRef } from 'vue'
import {
  buildSetAutoOrderPlans,
  type SetAutoOrderMode,
  type SetAutoOrderSong
} from '@shared/setAutoOrder'
import { useSetOrderRows } from './useSetOrderRows'
import { useSetOrderBridge } from './useSetOrderBridge'
import { useSetAutoOrderSession } from './useSetAutoOrderSession'

vi.mock('@renderer/components/confirmDialog', () => ({ default: async () => 'confirm' }))
vi.mock('@renderer/utils/mitt', () => ({ default: { emit: vi.fn() } }))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
vi.mock('@renderer/utils/setCueSelection', () => ({ runSetCueImport: vi.fn() }))

const track = (setItemId: string, bpm = 120): SetAutoOrderSong => ({
  setItemId,
  bpm,
  bpmDisplay: String(bpm),
  title: setItemId,
  key: '8A',
  artist: undefined,
  genre: undefined
})
function setup(count: number) {
  const tracks = shallowRef(Array.from({ length: count }, (_, i) => track(String(i))))
  const blocks = shallowRef([{ id: 'block', itemIds: ['2', '0'] }])
  const plans = shallowRef(buildSetAutoOrderPlans(tracks.value))
  const mode = ref<SetAutoOrderMode>('steady')
  const selectedIds = ref(['2', '0'])
  const previewOrderIds = shallowRef<string[] | null>([
    '2',
    '0',
    '1',
    ...tracks.value.slice(3).map((s) => s.setItemId)
  ])
  const notice = ref('')
  const bridge = useSetOrderBridge(selectedIds, notice)
  const model = { tracks, mode, plans, blocks, selectedIds, previewOrderIds }
  const rows = useSetOrderRows({ ...model, bridge: bridge.bridge, bridgeOrder: bridge.bridgeOrder })
  const previewError = ref<'retry' | 'restart' | null>(null)
  const session = useSetAutoOrderSession({
    ...model,
    ...rows,
    playlistUuid: 'set',
    libraryTreeUuid: 'lib',
    rowHeight: 48,
    dialogVisible: ref(true),
    closeWithAnimation: vi.fn(),
    onClose: vi.fn(),
    onLocate: vi.fn(),
    onResetBridge: bridge.resetBridge,
    panel: ref(null),
    viewport: ref(null),
    syncViewportMetrics: vi.fn(),
    priority: ref('balanced'),
    keepFirst: ref(true),
    keepLast: ref(false),
    harmonyMode: ref('auto'),
    selectionAnchor: ref(0),
    selectionFocus: ref(1),
    draggingIds: ref([]),
    blocksDirty: ref(true),
    loading: ref(false),
    busy: ref(false),
    rangeRunning: ref(false),
    confirmingDiscard: ref(false),
    notice,
    previewError,
    virtual: computed(() => false),
    changed: computed(() => true),
    hasUnsavedManualEdits: computed(() => true)
  })
  return { ...rows, ...model, bridge, session, previewError }
}
afterEach(() => vi.unstubAllGlobals())

describe('SET order drafts and bridge previews', () => {
  it('updates transitions, tempo rows and indices when cycling a curated bridge', async () => {
    const {
      bridge,
      preview,
      transitions,
      tableRows,
      baseOrder,
      trackIndexToRowIndex,
      rowIndexToTrackIndex
    } = setup(3)
    bridge.source.value = 'curated'
    await nextTick()
    bridge.openBridge()
    const orderedIds = ['2', '0', 'via', '1']
    bridge.bridge.value = {
      status: 'bridged',
      plan: { orderedIds, slots: [{ id: 'via', alternatives: ['alt'] }], unresolved: 0 },
      additions: [track('via', 151), track('alt')]
    }
    bridge.bridgeOrder.value = orderedIds
    expect(bridge.addedCount.value).toBe(1)
    expect(preview.value.map((row) => row.index)).toEqual([2, 0, -1, 1])
    expect(transitions.value[2]?.risks).toContain('tempo')
    expect(trackIndexToRowIndex(2)).toBe(3)
    expect(rowIndexToTrackIndex(3)).toBe(2)
    bridge.replaceBridge('via')
    expect(transitions.value[2]?.to.setItemId).toBe('alt')
    expect(tableRows.value).toHaveLength(4)
    expect(baseOrder.value).toEqual(['2', '0', '1'])
    bridge.resetBridge()
    expect(preview.value.map((row) => row.index)).toEqual([2, 0, 1])
  })

  it('keeps a draft opener block together when changing the local plan settings', async () => {
    const { session, preview, previewOrderIds } = setup(3)
    await session.choosePriority('harmonic')
    expect(previewOrderIds.value).toBeNull()
    expect(preview.value.map((row) => row.index)).toEqual([2, 0, 1])
  })

  it('replans against the displayed sequence but rejects a changed source roster', async () => {
    const { session, tracks, plans, blocks, previewOrderIds, previewError } = setup(10)
    const draftOrderIds = previewOrderIds.value
    const invoke = vi.fn().mockResolvedValue({
      status: 'preview',
      tracks: [...tracks.value].reverse(),
      plans: plans.value,
      blocks: []
    })
    vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
    await session.choosePriority('harmonic')
    await nextTick()
    expect(invoke).toHaveBeenCalledWith('setList:auto-order', {
      action: 'preview',
      playlistUuid: 'set',
      draftOrderIds,
      draftBlocks: blocks.value,
      options: { priority: 'harmonic', keepFirst: true, keepLast: false, harmonyMode: 'auto' }
    })
    expect(previewError.value).toBe('retry')
    expect(previewOrderIds.value).toEqual(draftOrderIds)
    expect(tracks.value[0].setItemId).toBe('0')
  })
})
