import { computed, ref, watch, shallowRef, nextTick, type Ref } from 'vue'
import {
  readVstSlots,
  vstValue,
  VST_SLOTS,
  VST_MIX_ID,
  VST_POINTS,
  type VstCatalog,
  type VstParam,
  type VstInspection,
  type VstPoint,
  type VstSlot,
  type VstEffect
} from '@shared/mixtapeVst'
import { studioMaster, updateStudioMaster } from './mixtapeStudioMasterState'
import {
  useVstFavorites,
  captureVstFavorite,
  captureNamedVst,
  vstMotionRange
} from './useVstFavorites'
import type { MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import { sampleVstWindow, storeSampleVst } from './studioSampleVst'
import type { VstBlockEdit } from './studioVstBlock'
import { vstPresetPlacement, type VstLibraryItem } from './studioVstLibrary'
import { vstPointClipboard, type VstSelection } from './studioVstSelection'
import { primaryVstLane, vstOccurrenceMap } from './studioVstOverview'
import { vstViewport } from './studioVstCurve'
import { clearVstCache, vstCall } from './studioVstAudio'
import type { useMixtape } from '../useMixtape'
import type { useMixtapePageUi } from './useMixtapePageUi'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'

export function useStudioVst(
  mix: ReturnType<typeof useMixtape>,
  ui: ReturnType<typeof useMixtapePageUi>,
  trackId: Ref<string>,
  busy: Ref<boolean>,
  master = false,
  sample?: Readonly<Ref<{ clip: MixtapeSampleClip; length: number } | undefined>>
) {
  const visible = ref(false)
  const hasEditor = ref(false)
  const traces = ref(new Map<number, VstPoint[]>())
  const inspectionId = ref(0)
  const captureOrigin: { id?: string; state?: string } = {}
  const reportState = (ok: boolean) =>
    ui.showToast(mix.t(ok ? 'mixtape.studio.vstStateSaved' : 'mixtape.studio.vstStateFailed'))
  const editorError = () => ui.showToast(mix.t('mixtape.studio.vstEditorFailed'))
  const live = ref(true)
  const streaming = ref(0)
  const pendingChain = shallowRef<VstSlot[]>()
  const problem = () => ui.showToast(mix.t('mixtape.studio.vstUnderrun'))
  const catalog = shallowRef<VstCatalog>({ effects: [], folders: [], failed: [] })
  const scanning = ref(false)
  const inspecting = ref(false)
  const error = ref('')
  const chosen = ref('')
  let locateSlot: string | undefined
  const occurrence = ref<number>()
  function openSlot(id?: string, at?: number) {
    occurrence.value = at
    locateSlot = id
    chosen.value = id ?? ''
    visible.value = true
  }
  const paramId = ref<number>()
  const nativeParameters = shallowRef<VstParam[]>()
  const track = computed(() => mix.tracks.value.find((t) => t.id === trackId.value))
  const chain = computed(() => {
    if (sample) return sample.value ? sampleVstWindow(sample.value.clip, sample.value.length) : []
    return master ? (studioMaster.value?.vst ?? []) : (track.value?.studioVst ?? [])
  })
  const trimmedSlots = computed(() =>
    (sample?.value?.clip.studioVst ?? []).filter(
      (s) => !chain.value.some((item) => item.id === s.id)
    )
  )
  const usedSlots = computed(() => sample?.value?.clip.studioVst?.length ?? chain.value.length)
  const slot = computed(() => chain.value.find((s) => s.id === chosen.value) ?? chain.value[0])
  const parameters = computed<VstParam[]>(() => {
    if (!nativeParameters.value || !slot.value) return []
    return [
      ...nativeParameters.value,
      {
        id: VST_MIX_ID,
        name: mix.t('mixtape.studio.vstMixParam'),
        value: slot.value.mix,
        default: 1,
        steps: 0,
        unit: '%',
        automate: true
      }
    ]
  })
  const param = computed(
    () => parameters.value.find((p) => p.id === paramId.value) ?? parameters.value[0]
  )
  const locked = computed(
    () =>
      busy.value ||
      mix.outputRunning.value ||
      ui.projectGainBusy.value ||
      (!!sample && ui.sampleClipProps.value.busy)
  )
  const placementTimeline = computed(() => {
    if (master || sample) {
      const start = sample?.value?.clip.startSec ?? 0
      const duration = master ? mix.timelineDurationSec.value : (sample?.value?.length ?? 0)
      if (!(duration > 0)) return
      const seconds = (sec: number) => sec
      return {
        start,
        end: start + duration,
        snap: {
          durationSec: duration,
          sourceDurationSec: duration,
          timeMap: { mapSourceToLocal: seconds, mapLocalToSource: seconds }
        }
      }
    }
    const song = track.value
    if (!song) return
    const item = mix.laneTracks.value.flat().find((it) => it.track.id === song.id)
    if (!item) return
    const start = item.startSec
    const snap = buildTrackRuntimeTempoSnapshot({
      track: { ...song, startSec: start },
      sourceDurationSec: mix.resolveTrackSourceDurationSeconds(song)
    })
    const local = occurrence.value === undefined ? undefined : occurrence.value - start
    return {
      start,
      end: start + snap.durationSec,
      mapAt: (time: number) => vstOccurrenceMap(snap, time - start),
      snap: { ...snap, timeMap: vstOccurrenceMap(snap, local) }
    }
  })
  const timeline = computed(() => (visible.value ? placementTimeline.value : undefined))
  function sourcePosition(line: NonNullable<typeof placementTimeline.value>, at: number) {
    const { start, end, snap } = line
    return snap.timeMap.mapLocalToSource(Math.max(0, Math.min(end - start, at - start)))
  }
  const cursor = computed(() =>
    timeline.value ? sourcePosition(timeline.value, mix.playheadSec.value) : 0
  )
  const zoom = shallowRef<ReturnType<typeof vstViewport>>()
  const duration = computed(() => timeline.value?.snap.sourceDurationSec || 1)
  const view = computed(() => zoom.value ?? { left: 0, width: duration.value })
  function frame(start: number, span: number) {
    const next = vstViewport(duration.value, start, span)
    zoom.value = next.width < duration.value ? next : undefined
  }
  function focusRange(a: number, b: number) {
    const span = Math.max(0.4, (b - a) * 1.24)
    frame((a + b - span) / 2, span)
  }
  watch([() => param.value?.id, () => slot.value?.id, duration], () => {
    if (!traces.value.size) zoom.value = undefined
  })
  // A main-timeline drag or undo can move a handle outside the rack zoom.
  // Follow the committed window only, so the ruler stays still during a drag.
  watch([() => slot.value?.range?.start, () => slot.value?.range?.end], ([start, end]) => {
    if (!zoom.value) return
    if (start === undefined || end === undefined) zoom.value = undefined
    else if (start < view.value.left || end > view.value.left + view.value.width)
      focusRange(start, end)
  })
  const blockDraft = shallowRef<VstBlockEdit>()
  const block = computed(() => blockDraft.value?.range ?? slot.value?.range)
  const draft = ref<VstPoint[]>()
  const points = computed<VstPoint[]>(() => {
    const p = param.value
    if (!p) return []
    const lanes = blockDraft.value?.lanes ?? slot.value?.lanes
    return lanes?.find((l) => l.id === p.id)?.points ?? [[0, p.value]]
  })
  const display = computed(
    () =>
      draft.value ?? (param.value ? traces.value.get(param.value.id) : undefined) ?? points.value
  )
  const value = computed(() => (display.value.length ? vstValue(display.value, cursor.value) : 0))
  const fail = () => {
    error.value = mix.t('mixtape.studio.vstFailed')
  }
  async function load(action: 'list' | 'scan' | 'folder' | 'forget', folder = '') {
    if (scanning.value) return
    scanning.value = true
    error.value = ''
    try {
      catalog.value = await vstCall<VstCatalog>(
        action === 'forget' ? { action, folder } : { action }
      )
      if (action !== 'list') clearVstCache()
    } catch {
      fail()
    } finally {
      scanning.value = false
    }
  }
  const inserted = ref<string>()
  watch(
    visible,
    (on) => {
      if (on) void load('list')
      else {
        inserted.value = undefined
        occurrence.value = undefined
        locateSlot = undefined
      }
    },
    { flush: 'sync' }
  )
  watch(trackId, () => {
    if (!sample || !trackId.value) visible.value = false
    chosen.value = ''
  })
  watch(
    [visible, () => slot.value?.uid, scanning, () => slot.value?.id, () => slot.value?.state],
    async ([active, uid, , id, state], previous, cleanup) => {
      if (
        active &&
        state &&
        id === captureOrigin.id &&
        state === captureOrigin.state &&
        previous[3] === id &&
        !scanning.value
      )
        return
      inspectionId.value++
      let stale = false
      cleanup(() => {
        stale = true
      })
      inspecting.value = false
      hasEditor.value = false
      nativeParameters.value = undefined
      paramId.value = undefined
      if (!active || !uid || scanning.value) return
      inspecting.value = true
      error.value = ''
      try {
        const { parameters: params, editor } = await vstCall<VstInspection>({
          action: 'inspect',
          uid,
          state
        })
        if (!stale) {
          hasEditor.value = editor
          nativeParameters.value = params
          const current = slot.value
          paramId.value = (current && primaryVstLane(current)) ?? params[0]?.id ?? VST_MIX_ID
          if (current && locateSlot === current.id) {
            locateSlot = undefined
            const range = current.range ?? vstMotionRange(current.lanes)
            if (range)
              void nextTick(() => {
                if (!stale && visible.value) focusRange(range.start, range.end)
              })
          }
        }
      } catch {
        if (!stale) fail()
      } finally {
        if (!stale) inspecting.value = false
      }
    },
    { flush: 'sync' }
  )
  async function save(list: VstSlot[], removeTrimmed?: string) {
    const playlistId = mix.mixtapePlaylistId.value,
      id = trackId.value
    const before = readVstSlots(chain.value),
      after = readVstSlots(list)
    if (!id || list.length !== after.length || locked.value) return false
    if (removeTrimmed && !trimmedSlots.value.some((s) => s.id === removeTrimmed)) return false
    if (!removeTrimmed && JSON.stringify(before) === JSON.stringify(after)) return true
    const isContinuous = (a: VstSlot[], b: VstSlot[]) =>
      id === trackId.value &&
      visible.value &&
      live.value &&
      streaming.value > 0 &&
      a.length === b.length &&
      a.every(
        (s, i) =>
          s.id === b[i].id &&
          s.bypass === b[i].bypass &&
          s.uid === b[i].uid &&
          s.state === b[i].state
      )
    if (sample) {
      if (!sample.value) return false
      busy.value = true
      pendingChain.value = after
      try {
        const { clip, length } = sample.value
        const base = removeTrimmed
          ? { ...clip, studioVst: clip.studioVst?.filter((s) => s.id !== removeTrimmed) }
          : clip
        const updated = storeSampleVst(base, length, after)
        // Use the same clip change and undo stack as trim, split and sample FX.
        return await ui.saveSampleClip(updated, clip.id, true, isContinuous(before, after))
      } catch (e) {
        console.error('Sample insert save failed', e)
        ui.showToast(mix.t('mixtape.sampleSaveFailed'))
        return false
      } finally {
        busy.value = false
        pendingChain.value = undefined
      }
    }
    async function write(a: VstSlot[], b: VstSlot[]) {
      if (locked.value || mix.mixtapePlaylistId.value !== playlistId) return false
      busy.value = true
      if (trackId.value === id) pendingChain.value = b
      try {
        if (master) {
          await updateStudioMaster({ beforeVst: a, vst: b })
          ui.audition.refreshMaster()
        } else {
          if (
            !(await vstCall<boolean>({
              action: 'save',
              playlistId,
              trackId: id,
              before: a,
              after: b
            }))
          )
            throw Error('VST3 edit conflict')
          const latest = mix.tracks.value.find((t) => t.id === id)
          if (!latest || mix.mixtapePlaylistId.value !== playlistId) return false
          latest.studioVst = b
        }
        const continuous = isContinuous(a, b)
        if (!continuous && (mix.transportPlaying.value || mix.transportDecoding.value))
          void mix.startTransportFrom(mix.playheadSec.value)
        return true
      } catch (e) {
        console.error('VST3 save failed', e)
        ui.showToast(mix.t('mixtape.studio.blockSaveError'))
        return false
      } finally {
        pendingChain.value = undefined
        busy.value = false
      }
    }
    if (!(await write(before, after))) return false
    ui.pushExternalUndoStep(
      () => write(after, before),
      () => write(before, after)
    )
    return true
  }
  const { favorites, change: saveFavorite } = useVstFavorites(() =>
    ui.showToast(mix.t('mixtape.studio.vstPresetError'))
  )
  function storePreset(name = '', motion = false) {
    if (!slot.value) return false
    const preset = name.trim()
      ? captureNamedVst(slot.value, cursor.value, name, motion)
      : captureVstFavorite(slot.value, cursor.value)
    if (!saveFavorite(preset.id, preset)) return false
    ui.showToast(mix.t('mixtape.studio.vstPresetSaved', { name: preset.name }))
    return true
  }
  function previewInsert(preset: VstSlot | undefined, at: number) {
    const line = placementTimeline.value
    if (!line || locked.value || usedSlots.value >= VST_SLOTS) return
    const { start, end, snap } = line
    const duration = snap.sourceDurationSec
    if (!(duration > 0) || !(end > start)) return
    const placed = vstPresetPlacement(preset, sourcePosition(line, at), duration, !!sample)
    const span = placed.range ?? vstMotionRange(placed.lanes)
    if (!span || sample) return { start: 0, end: 1 }
    const map = line.mapAt?.(at) ?? snap.timeMap
    const ratio = (s: number) => Math.max(0, Math.min(1, map.mapSourceToLocal(s) / (end - start)))
    const a = ratio(span.start),
      b = ratio(span.end)
    if (b > a) return { start: a, end: b }
  }
  async function addFromLibrary(item: VstLibraryItem, at = mix.playheadSec.value) {
    const effect = catalog.value.effects.find((e) => e.uid === item.uid)
    if (!effect || scanning.value || visible.value) return false
    return add(effect, item.preset, at)
  }
  async function add(effect: VstEffect, preset?: VstSlot, at?: number) {
    if (
      locked.value ||
      inspecting.value ||
      usedSlots.value >= VST_SLOTS ||
      (preset && preset.uid !== effect.uid)
    )
      return false
    const line = placementTimeline.value
    if (!line || !(line.snap.sourceDurationSec > 0)) {
      fail()
      return false
    }
    const id = crypto.randomUUID(),
      owner = trackId.value
    const next: VstSlot = {
      id,
      uid: effect.uid,
      name: effect.name,
      mix: preset?.mix ?? 1,
      ...vstPresetPlacement(
        preset,
        sourcePosition(line, at ?? mix.playheadSec.value),
        line.snap.sourceDurationSec,
        !!sample
      ),
      ...(preset?.state ? { state: preset.state } : {}),
      bypass: false
    }
    if (!(await save([...chain.value, next]))) return false
    if (trackId.value === owner) {
      chosen.value = id
      if (at !== undefined) {
        occurrence.value = at
        inserted.value = id
        visible.value = true
      }
    }
    return true
  }
  async function change(
    edit: Partial<Pick<VstSlot, 'mix' | 'bypass' | 'lanes' | 'state' | 'range'>>,
    nativeParams?: VstParam[]
  ) {
    const id = slot.value?.id
    if (!id || locked.value) return false
    const revision = inspectionId.value
    if (edit.state && nativeParams) {
      captureOrigin.id = id
      captureOrigin.state = edit.state
    }
    try {
      const saved = await save(chain.value.map((s) => (s.id === id ? { ...s, ...edit } : s)))
      if (saved && nativeParams && revision === inspectionId.value && slot.value?.id === id)
        nativeParameters.value = nativeParams
      return saved
    } finally {
      if (nativeParams) {
        captureOrigin.id = undefined
        captureOrigin.state = undefined
      }
    }
  }
  function move(by: number) {
    const list = chain.value.slice()
    const i = list.findIndex((s) => s.id === slot.value?.id)
    if (i < 0 || i + by < 0 || i + by >= list.length) return
    chosen.value = list[i].id
    list.splice(i + by, 0, ...list.splice(i, 1))
    void save(list)
  }
  const selection = shallowRef<VstSelection>()
  const pointClipboard = vstPointClipboard(mix)
  watch(
    [points, visible, trackId, () => slot.value?.id, () => param.value?.id],
    () => {
      selection.value = undefined
    },
    { flush: 'sync' }
  )
  function historyKey(e: KeyboardEvent) {
    if (
      !(e.ctrlKey || e.metaKey) ||
      e.altKey ||
      e.isComposing ||
      !['KeyZ', 'KeyY'].includes(e.code)
    )
      return false
    e.preventDefault()
    if (e.repeat || locked.value) return true
    if (e.code === 'KeyY' || e.shiftKey) {
      if (ui.canRedoMixParam.value) ui.handleRedoMixParam()
    } else if (ui.canUndoMixParam.value) ui.handleUndoMixParam()
    return true
  }
  async function setCurve(curve: VstPoint[], select?: VstSelection) {
    if (!param.value || !slot.value || curve.length > VST_POINTS) return
    const id = param.value.id
    const lanes = slot.value.lanes.filter((l) => l.id !== id)
    if (curve.length) lanes.push({ id, points: curve })
    const uid = slot.value.id,
      owner = trackId.value
    if (
      (await change({ lanes })) &&
      slot.value?.id === uid &&
      trackId.value === owner &&
      param.value?.id === id
    ) {
      selection.value = select
      return true
    }
    return false
  }
  function remove() {
    void save(chain.value.filter((s) => s.id !== slot.value?.id))
  }
  return {
    master,
    usedSlots,
    trimmedSlots,
    removeTrimmed: (id: string) => save(chain.value, id),
    sample: !!sample,
    inspectionId,
    reportState,
    hasEditor,
    traces,
    editorError,
    trackId,
    live,
    streaming,
    pendingChain,
    problem,
    view,
    zoom,
    frame,
    focusRange,
    draft,
    blockDraft,
    block,
    display,
    visible,
    chain,
    chosen,
    slot,
    param,
    paramId,
    parameters,
    scanning,
    inspecting,
    locked,
    error,
    catalog,
    load,
    inserted,
    previewInsert,
    addFromLibrary,
    add,
    favorites,
    saveFavorite,
    storePreset,
    nameRequest: ref(0),
    change,
    move,
    remove,
    openSlot,
    historyKey,
    selection,
    pointSummary: computed(() => {
      const range = selection.value
      if (!range || range.first === range.last) return
      const start = display.value[range.first]?.[0],
        end = display.value[range.last]?.[0]
      if (start === undefined || end === undefined) return
      return mix.t('mixtape.studio.vstSelectedPoints', {
        n: range.last - range.first + 1,
        s: (end - start).toFixed(2)
      })
    }),
    pointClipboard,
    tooManyPoints: () => ui.showToast(mix.t('mixtape.studio.vstPointLimit', { n: VST_POINTS })),
    setCurve,
    timeline,
    points,
    value,
    cursor
  }
}
