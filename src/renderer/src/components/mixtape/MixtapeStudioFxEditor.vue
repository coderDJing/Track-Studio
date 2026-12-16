<script setup lang="ts">
import { computed, ref, watch, inject, nextTick, onMounted, onScopeDispose, watchEffect } from 'vue'
import { moveFxPoint, useStudioFxSelection } from '../../composables/mixtape/useStudioFxSelection'
import { traceFxCurve, startFxBend, splitFxBend } from '../../composables/mixtape/studioFxBend'
import {
  secondaryPoints,
  commitSecondary,
  secondaryValue,
  type EditorPoint
} from '../../composables/mixtape/studioFxAxis'
import { filterPosition } from '../../composables/mixtape/studioFilterMotion'
import { fxRecorderKey } from '../../composables/mixtape/studioFxRecorder'
import type { useMixtape } from '../../composables/useMixtape'
import MixtapeFxLiveFaders from './MixtapeFxLiveFaders.vue'
import MixtapeFxPeriod from './MixtapeFxPeriod.vue'
import MixtapeFxBands from './MixtapeFxBands.vue'
import { fxPresetPanelKey } from '../../composables/mixtape/studioFxPresets'
import MixtapeFxPresets from './MixtapeFxPresets.vue'
import MixtapeFxPad from './MixtapeFxPad.vue'
import { useI18n } from 'vue-i18n'
import {
  STUDIO_FILTER_MIN_Q as lo,
  STUDIO_FILTER_MAX_Q as hi,
  studioFxGroups,
  defaultDelaySettings,
  delayDivisions,
  STUDIO_FX_MAX_POINTS,
  flipFxCurvePoints,
  hasCustomFxParameters,
  invertFxCurvePoints,
  resetFxRangeParameters,
  type StudioFxPoint,
  type StudioFxRange,
  type StudioTransitionEffect
} from '@shared/mixtapeStudioTransitionFx'
import { transGatePath } from '../../composables/mixtape/studioFxGrid'
import { useStudioFxFavorites } from '../../composables/mixtape/useStudioFxFavorites'
import { defaultFxCurve } from '../../composables/mixtape/studioTransitionFxPlan'
import { transitionMusicalClock } from '../../composables/mixtape/timelineBeatNavigation'
import type { StudioTransitionFxControls } from '../../composables/mixtape/useStudioTransitionFx'
import type { SampleFxScope } from '../../composables/mixtape/studioSampleFx'
import type { TransitionDirectoryRow } from '../../composables/mixtape/transitionDirectory'
import type { useTransitionAudition } from '../../composables/mixtape/useTransitionAudition'
import type { MixtapeTrack } from '../../composables/mixtape/types'
import {
  applyLibraryPreset,
  type FxLibraryItem,
  type FxPresetTarget
} from '../../composables/mixtape/studioFxLibrary'
import type { VstRack, LibraryScope } from '../../composables/mixtape/studioVstLibrary'
import MixtapeScratchPattern from './MixtapeScratchPattern.vue'
import MixtapeFxBank from './MixtapeFxBank.vue'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'

const props = defineProps<{
  rack?: VstRack
  transport?: ReturnType<typeof useMixtape>
  blockId?: string
  fx: StudioTransitionFxControls
  row: TransitionDirectoryRow | SampleFxScope
  sourceDurationOf: (track: MixtapeTrack) => number
  audition?: ReturnType<typeof useTransitionAudition>
}>()
const { t } = useI18n()
const selected = computed(() => props.fx.selected)
const { favorites, lengths, error, remember } = useStudioFxFavorites()
const name = (effect: StudioTransitionEffect) => t('mixtape.studio.transitionEffects.' + effect)
const range = computed<StudioFxRange>(() => props.fx.ranges[selected.value] ?? { start: 0, end: 1 })
const deck = computed(() =>
  props.audition && selected.value === 'scratch' && range.value.scratchDeck === 'incoming' ? 1 : 0
)
const targetId = computed(() =>
  'trackId' in props.row ? props.row.trackId : props.row.items[deck.value].track.id
)
const timing = computed(() => {
  const { start, end } = props.row
  const clock =
    'clock' in props.row
      ? props.row.clock
      : transitionMusicalClock(props.row.items[deck.value], props.sourceDurationOf)
  const beat = (fraction: number) => clock.beatAt(start + fraction * (end - start))
  const origin = beat(range.value.start)
  return { clock, origin, length: Math.max(0.001, beat(range.value.end) - origin) }
})
const cursor = computed(() => {
  const { clock, origin, length } = timing.value
  const at = (clock.beatAt(props.fx.playhead()) - origin) / length
  return at >= 0 && at <= 1 ? at : undefined
})
const pad = ref<HTMLElement>()
const draft = ref<StudioFxPoint[]>()
const delay = computed(() => range.value.delay ?? defaultDelaySettings(selected.value))
const divisions = ['1/8', '1/4', '1/3', '1/2', '2/3', '3/4', '1']
const feedbackDraft = ref<number>()
function updateDelay(key: 'beats' | 'feedback', value: number) {
  feedbackDraft.value = undefined
  apply({ ...range.value, delay: { ...delay.value, [key]: value } })
}
const mixDraft = ref<number>()
const mix = computed(() => mixDraft.value ?? Math.round((settings.value.mix ?? 1) * 100))
function wheelFeedback(event: WheelEvent) {
  if (surface.value?.busy || props.fx.busy) return
  const dir = event.deltaY < 0 ? 1 : event.deltaY > 0 ? -1 : 0
  if (!dir) return
  const cur = feedbackDraft.value ?? Math.round(delay.value.feedback * 100)
  const next = Math.min(80, Math.max(0, cur + dir * (event.shiftKey ? 1 : 5)))
  if (next === cur) return
  updateDelay('feedback', next / 100)
}
function wheelDelayBeats(event: WheelEvent) {
  if (surface.value?.busy || props.fx.busy) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const idx = delayDivisions.findIndex((item) => item === delay.value.beats)
  if (idx < 0) return
  const nextIdx = Math.max(0, Math.min(delayDivisions.length - 1, idx + (delta < 0 ? 1 : -1)))
  if (nextIdx !== idx) updateDelay('beats', delayDivisions[nextIdx])
}
function wheelMix(event: WheelEvent) {
  if (surface.value?.busy || props.fx.busy) return
  const dir = event.deltaY < 0 ? 1 : event.deltaY > 0 ? -1 : 0
  if (!dir) return
  const cur = mix.value
  const next = Math.min(100, Math.max(0, cur + dir * (event.shiftKey ? 1 : 5)))
  if (next === cur) return
  mixDraft.value = undefined
  adjustSettings({ mix: next / 100 })
}
const active = ref<number>()
const scratch = computed(() => selected.value === 'scratch')
const presets = ref(false)
const presetScope = ref<LibraryScope>('bank')
const browsingPlugins = computed(() => presets.value && presetScope.value === 'vst')
defineExpose({ browsingPlugins })
function browseBank(mode: 'bank' | 'vst') {
  presetScope.value = mode
  if (mode === 'vst') presets.value = true
}
watch(presets, (open) => {
  if (!open) presetScope.value = 'bank'
})
const presetToggle = ref<HTMLButtonElement>()
async function closePresets() {
  presets.value = false
  await nextTick()
  presetToggle.value?.focus({ preventScroll: true })
}
const bankPanel = ref<InstanceType<typeof MixtapeFxBank>>()
const presetTarget = computed<FxPresetTarget>(() =>
  props.fx.insertBlock ? 'track' : 'trackId' in props.row ? 'sample' : 'transition'
)
const presetPanel = inject(fxPresetPanelKey)
const presetBrowser = ref<InstanceType<typeof MixtapeFxPresets>>()
async function saveAs(effect: StudioTransitionEffect) {
  if (effect !== selected.value || surface.value?.busy || props.fx.busy) return
  surface.value?.clearTrial()
  presetScope.value = 'bank'
  presets.value = true
  await nextTick()
  presetBrowser.value?.focusName()
}
onMounted(() => {
  if (presetPanel) presetPanel.value = saveAs
})
onScopeDispose(() => {
  if (presetPanel?.value === saveAs) presetPanel.value = undefined
})
const xy = ref(false)
function openMixer() {
  xy.value = !!props.transport
}
const surface = ref<InstanceType<typeof MixtapeFxPad>>()
const presetSource = computed(() => {
  const trial = surface.value?.trialPreset
  const value = trial ?? range.value
  const newRange = props.fx.newRange
  const useNewLength =
    newRange && (!props.fx.active.includes(selected.value) || (trial && cursor.value === undefined))
  const beats = useNewLength ? blockLength(newRange()) : timing.value.length
  return {
    range: presetTarget.value === 'track' ? { ...value, start: 0, end: 1 } : value,
    beats: Math.max(0.001, beats),
    trial: !!trial
  }
})
function placePreset(item: FxLibraryItem, replace: boolean) {
  if (surface.value?.busy || !applyLibraryPreset(props.fx, item, presetTarget.value, replace))
    return
  surface.value?.clearTrial()
  presets.value = false
}
const liveSurface = computed(() =>
  props.transport?.transportPlaying.value ? surface.value : undefined
)
const settings = computed(() => surface.value?.settings ?? range.value)
function adjustSettings(change: Pick<StudioFxRange, 'mix' | 'bands' | 'period'>) {
  const pad = surface.value
  if (pad && (liveSurface.value || pad.hasTrial)) pad.setTrial(change)
  else apply({ ...range.value, ...change })
}
const recorder = inject(fxRecorderKey)
const secondary = ref(false)
async function recordEffect() {
  if (browsingPlugins.value || scratch.value) return
  if (presets.value) {
    presets.value = false
    await nextTick()
  }
  if (!xy.value) {
    xy.value = true
    await nextTick()
  }
  void surface.value?.toggle()
}
onMounted(() => {
  if (recorder && props.transport) recorder.toggle.value = recordEffect
})
watchEffect(() => {
  if (!recorder || recorder.toggle.value !== recordEffect) return
  recorder.active.value = !!surface.value?.busy
  recorder.take.value = surface.value?.take
  recorder.disabled.value = props.fx.busy || browsingPlugins.value || scratch.value
  recorder.secondary.value = !xy.value && !presets.value && secondary.value
})
onScopeDispose(() => {
  if (recorder && recorder.toggle.value === recordEffect) {
    recorder.toggle.value = undefined
    recorder.active.value = false
    recorder.take.value = undefined
    recorder.disabled.value = false
    recorder.secondary.value = false
  }
})
const bipolar = computed(() => selected.value === 'filter')
const trans = computed(() => selected.value === 'trans')
const pitch = computed(() => selected.value === 'pitch')
const isDelay = computed(() => studioFxGroups.time.some((key) => key === selected.value))
watch(
  [selected, () => props.blockId],
  () => {
    const r = range.value
    secondary.value = !!(
      pitch.value &&
      props.blockId &&
      r.start === 0 &&
      r.end >= 0.99999 &&
      r.curve?.every((p) => p.amount === 1 && p.pitch !== undefined)
    )
  },
  { immediate: true }
)
watch(secondary, () => {
  cancel()
  group.reset()
})
const neutral = computed(() => (bipolar.value && !secondary.value ? 0.5 : 0))
const sourcePoints = computed(
  () => range.value.curve ?? defaultFxCurve(selected.value, timing.value.length)
)
const showSecondary = computed(() =>
  sourcePoints.value.some(
    (p) =>
      p.q !== undefined ||
      p.feedbackScale !== undefined ||
      p.gateWidth !== undefined ||
      p.pitch !== undefined
  )
)
const referenceLine = computed(() =>
  (secondary.value ? traceFxCurve(sourcePoints.value) : sourcePoints.value)
    .map((p) => {
      const v = secondary.value
        ? bipolar.value
          ? (1 + p.amount) / 2
          : p.amount
        : secondaryValue(selected.value, p)
      return [p.at * 100, 100 - v * 100].join(',')
    })
    .join(' ')
)
const points = computed(() => {
  if (draft.value) return draft.value
  const value = sourcePoints.value
  if (secondary.value) return secondaryPoints(selected.value, value)
  return bipolar.value ? value.map((p) => ({ ...p, amount: (1 + p.amount) / 2 })) : value
})
const gatePath = computed(() =>
  transGatePath(timing.value, points.value, secondary.value, range.value.period)
)
const line = (amount: number) =>
  (secondary.value ? points.value : traceFxCurve(points.value))
    .map((p) =>
      [p.at * 100, 100 * (1 - neutral.value) - amount * (p.amount - neutral.value)].join(',')
    )
    .join(' ')
function applyCurve(points: EditorPoint[]) {
  const curve = secondary.value
    ? commitSecondary(selected.value, points, sourcePoints.value)
    : bipolar.value
      ? points.map((p) => {
          const original = sourcePoints.value.find((q) => q.at === p.at)
          return {
            ...p,
            amount:
              original && (original.amount + 1) / 2 === p.amount
                ? original.amount
                : fixed(p.amount * 2 - 1)
          }
        })
      : points
  apply({ ...range.value, curve })
}
const percent = (v: number) =>
  secondary.value
    ? bipolar.value
      ? 'Q ' + (lo + (hi - lo) * v).toFixed(2)
      : pitch.value
        ? (24 * v - 12).toFixed(2) + ' ' + t('mixtape.studio.pitchAxis')
        : Math.round(v * (trans.value ? 1 : delay.value.feedback) * 100) + '%'
    : bipolar.value
      ? t('mixtape.studio.deckFilterValue', { value: Math.round((v - 0.5) * 200) })
      : Math.round(v * 100) + '%'
const fixed = (v: number) => Number(v.toFixed(5))
const clamp = (v: number, min = 0, max = 1) => Math.min(max, Math.max(min, v))
function favorite(effect: StudioTransitionEffect) {
  const value = props.fx.ranges[effect] ?? { start: 0, end: 1 }
  const source =
    selected.value === effect ? presetSource.value : { range: value, beats: blockLength(value) }
  remember(effect, favorites.value[effect] ? undefined : source.range, source.beats)
}
function blockLength(value: StudioFxRange) {
  const { start, end } = props.row
  return (
    timing.value.clock.beatAt(start + (end - start) * value.end) -
    timing.value.clock.beatAt(start + (end - start) * value.start)
  )
}
function apply(value: StudioFxRange) {
  if (!props.fx.busy) props.fx.apply(selected.value, value)
}
function applyPreset(value?: StudioFxRange, beats?: number) {
  const effect = selected.value
  const fx = props.fx
  if (!value || fx.busy || surface.value?.busy) return
  presets.value = false
  if (fx.insertBlock && fx.newRange && !fx.active.includes(effect)) {
    fx.insertBlock(effect, { ...value, ...fx.newRange(beats) })
  } else
    apply(props.audition ? value : { ...value, start: range.value.start, end: range.value.end })
}
function changeMix() {
  adjustSettings({ mix: mix.value / 100 })
  mixDraft.value = undefined
}
const group = useStudioFxSelection(
  points,
  applyCurve,
  () => timing.value.length,
  undefined,
  () => pitch.value && secondary.value
)
function unitAt(e: PointerEvent) {
  const rect = pad.value!.getBoundingClientRect()
  return clamp((e.clientX - rect.left) / rect.width)
}
let bend: ReturnType<typeof startFxBend>
let gesture:
  | { id: number; index: number; original: StudioFxPoint[]; start: StudioFxPoint[]; x: number }
  | undefined
function abortGesture(event: PointerEvent) {
  group.finish(event)
  cancel()
}
function cancel() {
  bend = undefined
  draft.value = undefined
  gesture = undefined
  active.value = undefined
  mixDraft.value = undefined
}
watch([selected, () => props.blockId, targetId, () => props.row.start, () => props.row.end], () => {
  cancel()
  group.reset()
})
function fromPointer(e: PointerEvent) {
  const rect = pad.value!.getBoundingClientRect()
  let at = unitAt(e)
  const beats = timing.value.length
  if (!e.ctrlKey && !e.metaKey && !e.altKey) at = clamp(Math.round(at * beats) / beats)
  return { at: fixed(at), amount: fixed(clamp((rect.bottom - e.clientY) / rect.height)) }
}
function adjust(list: StudioFxPoint[], index: number, value: StudioFxPoint) {
  const left = list[index - 1],
    right = list[index + 1]
  const gap = left && right ? Math.min(0.00001, (right.at - left.at) / 3) : 0
  const at = left && right ? clamp(value.at, left.at + gap, right.at - gap) : list[index].at
  list[index] = { ...list[index], at, amount: clamp(value.amount) }
}
function begin(e: PointerEvent) {
  if (!e.isPrimary || e.button !== 0 || props.fx.busy || gesture || !pad.value) return
  const list = points.value.map((p) => ({ ...p }))
  const original = list.slice()
  const target = (e.target as HTMLElement).closest<HTMLElement>('[data-fx-point]')
  let index = target ? Number(target.dataset.fxPoint) : -1
  if (group.begin(e, pad.value, index === -1 ? undefined : index, unitAt(e))) return
  if (index === -1 && !secondary.value && e.altKey) {
    const at = unitAt(e)
    const rect = pad.value.getBoundingClientRect()
    if (Math.abs(rect.bottom - e.clientY - filterPosition(list, at).amount * rect.height) < 9) {
      bend = startFxBend(list, at, e.clientY, rect.height)
      if (bend) index = list.findIndex((p) => p.at > at) - 1
    }
  }
  if (index === -1) {
    const p = fromPointer(e)
    index = list.findIndex((v) => Math.abs(v.at - p.at) < 0.00001)
    if (index < 0) {
      if (list.length >= STUDIO_FX_MAX_POINTS) return
      index = list.findIndex((v) => v.at > p.at)
      const {
        gateWidth,
        feedbackScale,
        q,
        pitch: semitones
      } = filterPosition(sourcePoints.value, p.at)
      list.splice(index, 0, {
        ...p,
        ...(secondary.value && { level: filterPosition(sourcePoints.value, p.at).amount }),
        ...splitFxBend(list, index, p.at),
        ...(pitch.value && semitones !== undefined && { pitch: semitones }),
        ...(trans.value && gateWidth !== undefined && { gateWidth }),
        ...(isDelay.value && feedbackScale !== undefined && { feedbackScale }),
        ...(bipolar.value && showSecondary.value && { q })
      })
    } else adjust(list, index, p)
  }
  target?.focus({ preventScroll: true })
  gesture = { id: e.pointerId, index, original, start: list, x: e.clientX }
  pad.value.setPointerCapture(e.pointerId)
  active.value = index
  draft.value = list
}
function move(e: PointerEvent) {
  if (pad.value && group.move(e, unitAt(e))) return
  if (gesture?.id !== e.pointerId || !draft.value) return
  if (bend) {
    draft.value = bend(e.clientY)
    return
  }
  const { start, index, x } = gesture
  const p = fromPointer(e)
  const result = moveFxPoint(
    start,
    index,
    Math.abs(e.clientX - x) < 2 ? start[index].at : p.at,
    p.amount
  )
  draft.value = result.curve
  active.value = result.index
}
function end(e: PointerEvent) {
  if (group.finish(e) || gesture?.id !== e.pointerId || !draft.value) return
  const curve = draft.value.map((p) => ({ ...p }))
  if (JSON.stringify(curve) !== JSON.stringify(gesture.original)) applyCurve(curve)
  cancel()
}
function resetPoint(i: number) {
  if (props.fx.busy || gesture) return
  const list = points.value.slice()
  const p = list[i]
  if (!p || p.amount === neutral.value) return
  list[i] = { ...p, amount: neutral.value }
  applyCurve(list)
}
function remove(i: number) {
  if (i === 0 || i === points.value.length - 1 || gesture) return
  applyCurve(points.value.filter((_, j) => i !== j))
}
function doubleClickPoint(i: number) {
  if (i === 0 || i === points.value.length - 1) resetPoint(i)
  else remove(i)
}
function wheelPoint(event: WheelEvent, i: number) {
  if (props.fx.busy || gesture || !event.deltaY) return
  const list = points.value.slice()
  const p = list[i]
  if (!p) return
  const step = event.shiftKey ? 0.01 : 0.05
  const nextAmount = fixed(clamp(p.amount + (event.deltaY < 0 ? step : -step)))
  if (nextAmount === p.amount) return
  list[i] = { ...p, amount: nextAmount }
  active.value = i
  applyCurve(list)
}
function key(e: KeyboardEvent, i: number) {
  if (props.fx.busy || group.key(e)) return
  if (e.key === 'Escape') {
    cancel()
    return
  }
  if (
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey &&
    (e.code === 'BracketLeft' || e.code === 'BracketRight' || e.key === '[' || e.key === ']')
  ) {
    const dir = e.code === 'BracketRight' || e.key === ']' ? 1 : -1
    const nextIdx = Math.max(0, Math.min(points.value.length - 1, i + dir))
    const btn = pad.value?.querySelector<HTMLButtonElement>(`[data-fx-point="${nextIdx}"]`)
    if (btn) {
      e.preventDefault()
      active.value = nextIdx
      btn.focus({ preventScroll: true })
    }
    return
  }
  if (
    e.key === 'Home' ||
    (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === '0' || e.code === 'KeyR'))
  ) {
    e.preventDefault()
    resetPoint(i)
    return
  }
  if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault()
    remove(i)
    return
  }
  if (!e.key.startsWith('Arrow')) return
  e.preventDefault()
  const list = points.value.slice()
  const p = list[i]
  const dx = (e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0) / timing.value.length
  const dy = (e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0) * group.step(e)
  if (dx) adjust(list, i, { at: p.at + dx, amount: p.amount })
  else list[i] = { ...p, amount: clamp(p.amount + dy) }
  applyCurve(list)
}
function onPadKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    cancel()
    return
  }
  if (props.fx.busy || group.key(e) || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return
  const quickShapes = ['rampUp', 'arch', 'valley', 'hold', 'rampDown'] as const
  if (!secondary.value && e.key >= '1' && e.key <= '5') {
    e.preventDefault()
    applyQuickFxShape(quickShapes[Number(e.key) - 1])
  } else if (e.code === 'KeyF' && points.value.length >= 2) {
    e.preventDefault()
    apply({ ...range.value, curve: flipFxCurvePoints(sourcePoints.value) })
  } else if (e.code === 'KeyI' && points.value.length >= 2 && !secondary.value) {
    e.preventDefault()
    apply({ ...range.value, curve: invertFxCurvePoints(sourcePoints.value, bipolar.value) })
  } else if ((e.key === '0' || e.code === 'KeyR') && hasCustomFxParameters(range.value)) {
    e.preventDefault()
    apply(resetFxRangeParameters(range.value))
  }
}
const padHover = ref<{ at: number; amount: number } | null>(null)
function updatePadHover(event: PointerEvent) {
  const el = pad.value
  if (!el || active.value !== undefined) {
    padHover.value = null
    return
  }
  const rect = el.getBoundingClientRect()
  if (!(rect.width > 0) || !(rect.height > 0)) return
  const at = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
  const raw = Math.max(0, Math.min(1, 1 - (event.clientY - rect.top) / rect.height))
  padHover.value = { at, amount: raw }
}
function applyQuickFxShape(shape: 'rampUp' | 'arch' | 'valley' | 'hold' | 'rampDown') {
  if (props.fx.busy || secondary.value) return
  const curve: StudioFxPoint[] = bipolar.value
    ? shape === 'rampUp'
      ? [
          { at: 0, amount: 0 },
          { at: 0.94, amount: 0.85 },
          { at: 1, amount: 0 }
        ]
      : shape === 'arch'
        ? [
            { at: 0, amount: 0 },
            { at: 0.5, amount: -0.8 },
            { at: 1, amount: 0 }
          ]
        : shape === 'valley'
          ? [
              { at: 0, amount: 0.75 },
              { at: 0.5, amount: 0 },
              { at: 1, amount: 0.75 }
            ]
          : shape === 'hold'
            ? [
                { at: 0, amount: 0 },
                { at: 0.05, amount: 0.8 },
                { at: 0.95, amount: 0.8 },
                { at: 1, amount: 0 }
              ]
            : [
                { at: 0, amount: 0 },
                { at: 0.06, amount: 0.85 },
                { at: 1, amount: 0 }
              ]
    : shape === 'rampUp'
      ? [
          { at: 0, amount: 0 },
          { at: 0.96, amount: 1 },
          { at: 1, amount: 0 }
        ]
      : shape === 'arch'
        ? [
            { at: 0, amount: 0 },
            { at: 0.5, amount: 1 },
            { at: 1, amount: 0 }
          ]
        : shape === 'valley'
          ? [
              { at: 0, amount: 1 },
              { at: 0.5, amount: 0 },
              { at: 1, amount: 1 }
            ]
          : shape === 'hold'
            ? [
                { at: 0, amount: 0 },
                { at: 0.04, amount: 1 },
                { at: 0.96, amount: 1 },
                { at: 1, amount: 0 }
              ]
            : [
                { at: 0, amount: 0 },
                { at: 0.04, amount: 1 },
                { at: 1, amount: 0 }
              ]
  apply({ ...range.value, curve })
}
</script>
<template>
  <div class="fx-editor" :class="{ 'track-shape': !audition }">
    <MixtapeFxBank
      ref="bankPanel"
      :rack="rack"
      :plugins="browsingPlugins"
      :fx="fx"
      :row="row"
      :busy="surface?.busy"
      :favorites="favorites"
      :audition="audition"
      @browse="browseBank"
      @favorite="favorite"
      @mixer="openMixer"
    />
    <MixtapeFxPresets
      v-if="presets"
      ref="presetBrowser"
      v-model:scope="presetScope"
      :rack="rack"
      :filter-uid="bankPanel?.filterUid"
      :effect="selected"
      :range="presetSource.range"
      :beats="presetSource.beats"
      :trial="presetSource.trial"
      :target="presetTarget"
      :can-replace="fx.active.includes(selected)"
      :bank="bankPanel?.bank"
      :busy="fx.busy"
      @close="closePresets"
      @apply="placePreset"
    />
    <MixtapeScratchPattern
      v-if="scratch && !presets"
      :fx="fx"
      :range="range"
      :cursor="cursor"
      :timing="timing"
      :transition="!!audition"
      :track-id="targetId"
      :transport="transport"
      :blocked="fx.busy || !!audition?.playingOrStarting.value"
    />
    <MixtapeFxPad
      v-else-if="xy && transport && !scratch"
      v-show="!presets"
      ref="surface"
      :key="JSON.stringify([targetId, blockId, selected, row.start, row.end])"
      :browsing="presets"
      :mix="transport"
      :track-id="targetId"
      :fx="fx"
      :row="row"
      :timing="timing"
      :range="range"
      @curve="xy = false"
      @before-record="audition?.close()"
    />
    <div v-else-if="!presets" class="shape">
      <div class="summary">
        <strong>{{ name(selected) }}</strong>
        <button
          v-if="bipolar || isDelay || pitch || trans"
          type="button"
          data-secondary
          :disabled="fx.busy"
          :aria-pressed="secondary"
          @click="secondary = !secondary"
        >
          {{
            bipolar
              ? 'Q'
              : t(
                  trans
                    ? 'mixtape.studio.gateWidth'
                    : pitch
                      ? 'mixtape.studio.pitchAxis'
                      : 'mixtape.studio.delayFeedback'
                )
          }}
        </button>
        <span v-if="active !== undefined && points[active]"
          >{{ (points[active].at * timing.length).toFixed(2) }} / {{ timing.length.toFixed(1) }} ·
          {{ percent(points[active].amount) }}</span
        >
        <span v-else-if="padHover" class="fx-hover-readout"
          >{{ (padHover.at * timing.length).toFixed(2) }} / {{ timing.length.toFixed(1) }} ·
          {{ percent(padHover.amount) }}</span
        >
        <small v-else-if="!transport">{{ t('mixtape.studio.fxShapeHint') }}</small>
        <button v-if="transport" data-filter-pad type="button" @click="xy = true">
          {{ bipolar || isDelay || pitch || trans ? 'XY · ' : '' }}{{ t('mixtape.studio.motion') }}
        </button>
        <template v-if="!secondary">
          <BubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            type="button"
            data-fx-shape="rampUp"
            :disabled="fx.busy"
            :title="t('mixtape.studio.fxShapeRampUp')"
            :aria-label="t('mixtape.studio.fxShapeRampUp')"
            @click="applyQuickFxShape('rampUp')"
          >
            ↗
          </BubbleBoxTrigger>
          <BubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            type="button"
            data-fx-shape="arch"
            :disabled="fx.busy"
            :title="t('mixtape.studio.fxShapeArch')"
            :aria-label="t('mixtape.studio.fxShapeArch')"
            @click="applyQuickFxShape('arch')"
          >
            ⌒
          </BubbleBoxTrigger>
          <BubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            type="button"
            data-fx-shape="valley"
            :disabled="fx.busy"
            :title="t('mixtape.studio.fxShapeValley')"
            :aria-label="t('mixtape.studio.fxShapeValley')"
            @click="applyQuickFxShape('valley')"
          >
            ⌣
          </BubbleBoxTrigger>
          <BubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            type="button"
            data-fx-shape="hold"
            :disabled="fx.busy"
            :title="t('mixtape.studio.fxShapeHold')"
            :aria-label="t('mixtape.studio.fxShapeHold')"
            @click="applyQuickFxShape('hold')"
          >
            ⊓
          </BubbleBoxTrigger>
          <BubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            type="button"
            data-fx-shape="rampDown"
            :disabled="fx.busy"
            :title="t('mixtape.studio.fxShapeRampDown')"
            :aria-label="t('mixtape.studio.fxShapeRampDown')"
            @click="applyQuickFxShape('rampDown')"
          >
            ↘
          </BubbleBoxTrigger>
        </template>
        <BubbleBoxTrigger
          v-if="points.length >= 2"
          tag="button"
          wrapper-tag="span"
          type="button"
          data-fx-flip
          :disabled="fx.busy"
          :title="t('mixtape.studio.fxFlipCurve')"
          :aria-label="t('mixtape.studio.fxFlipCurve')"
          @click="apply({ ...range, curve: flipFxCurvePoints(sourcePoints) })"
        >
          ⇄
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          v-if="points.length >= 2 && !secondary"
          tag="button"
          wrapper-tag="span"
          type="button"
          data-fx-invert
          :disabled="fx.busy"
          :title="t(bipolar ? 'mixtape.studio.fxInvertFilter' : 'mixtape.studio.fxInvertCurve')"
          :aria-label="
            t(bipolar ? 'mixtape.studio.fxInvertFilter' : 'mixtape.studio.fxInvertCurve')
          "
          @click="apply({ ...range, curve: invertFxCurvePoints(sourcePoints, bipolar) })"
        >
          ⇅
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          v-if="hasCustomFxParameters(range)"
          tag="button"
          wrapper-tag="span"
          type="button"
          data-fx-reset
          :disabled="fx.busy"
          :title="t('mixtape.studio.fxResetCurve')"
          :aria-label="t('mixtape.studio.fxResetCurve')"
          @click="apply(resetFxRangeParameters(range))"
        >
          ↺
        </BubbleBoxTrigger>
      </div>
      <div
        ref="pad"
        class="shape-pad"
        tabindex="0"
        :aria-label="name(selected)"
        @keydown.self.stop="onPadKeydown"
        @blur="group.reset"
        @pointerdown.stop.prevent="begin"
        @pointermove.stop="
          (event) => {
            move(event)
            updatePadHover(event)
          }
        "
        @pointerleave="padHover = null"
        @pointerup.stop="end"
        @lostpointercapture="abortGesture"
        @pointercancel="abortGesture"
        @contextmenu.prevent
      >
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path
            d="M25 0V100M50 0V100M75 0V100M0 25H100M0 50H100M0 75H100"
            fill="none"
            stroke="var(--border)"
            vector-effect="non-scaling-stroke"
          />
          <path
            v-if="trans"
            :d="gatePath"
            fill="var(--studio-sample)"
            opacity=".15"
            data-gate-open
          />
          <polyline
            v-if="secondary || showSecondary"
            class="secondary-line"
            :points="referenceLine"
            stroke="var(--text-weak)"
            stroke-dasharray="3 2"
            fill="none"
            vector-effect="non-scaling-stroke"
          />
          <polygon
            :points="
              '0,' +
              (1 - neutral) * 100 +
              ' ' +
              line(secondary ? 100 : mix) +
              ' 100,' +
              (1 - neutral) * 100
            "
            fill="var(--studio-amber)"
            opacity=".14"
          />
          <polyline
            :points="line(100)"
            stroke="var(--studio-amber)"
            fill="none"
            stroke-width="1.5"
            vector-effect="non-scaling-stroke"
          />
          <polyline
            v-if="!secondary && mix !== 100"
            :points="line(mix)"
            stroke="var(--studio-sample)"
            stroke-dasharray="4 2"
            fill="none"
            vector-effect="non-scaling-stroke"
          />
        </svg>
        <i
          v-if="group.band.value"
          class="fx-selection"
          :style="{
            left: group.band.value[0] * 100 + '%',
            width: (group.band.value[1] - group.band.value[0]) * 100 + '%'
          }"
        ></i>
        <span v-if="bipolar && !secondary" class="filter-direction" aria-hidden="true">HPF</span>
        <span v-if="bipolar && !secondary" class="filter-direction low" aria-hidden="true"
          >LPF</span
        >
        <i v-if="cursor !== undefined" class="cursor" :style="{ left: cursor * 100 + '%' }"></i>
        <button
          v-for="(point, index) in points"
          :key="index"
          type="button"
          :data-fx-point="index"
          :class="{ dragging: index === active, marked: group.includes(index) }"
          :style="{ left: point.at * 100 + '%', top: (1 - point.amount) * 100 + '%' }"
          :aria-label="name(selected) + ' ' + (index + 1) + ' · ' + percent(point.amount)"
          @keydown.stop="key($event, index)"
          @wheel.prevent.stop="wheelPoint($event, index)"
          @dblclick.prevent.stop="doubleClickPoint(index)"
          @contextmenu.prevent.stop="remove(index)"
        />
      </div>
    </div>
    <div v-if="!presets" class="controls">
      <MixtapeFxPeriod
        :effect="selected"
        :value="settings.period"
        :disabled="surface?.busy || fx.busy"
        @change="adjustSettings({ period: $event })"
      />
      <MixtapeFxLiveFaders
        v-if="liveSurface"
        :surface="liveSurface"
        :effect="selected"
        :feedback="delay.feedback"
        :disabled="fx.busy || liveSurface.loading"
      />
      <div v-else-if="isDelay" class="delay-controls">
        <select
          data-delay-beats
          :aria-label="t('mixtape.studio.delayBeats')"
          :value="delay.beats"
          :disabled="surface?.busy || fx.busy"
          @change="updateDelay('beats', Number(($event.target as HTMLSelectElement).value))"
          @wheel.prevent="wheelDelayBeats"
          @dblclick="updateDelay('beats', defaultDelaySettings(selected).beats)"
        >
          <option v-for="(value, i) in delayDivisions" :key="value" :value="value">
            {{ t('mixtape.studio.delayBeatUnit', { n: divisions[i] }) }}
          </option>
        </select>
        <label
          >{{ t(showSecondary ? 'mixtape.studio.delayCeiling' : 'mixtape.studio.delayFeedback')
          }}<output
            @dblclick="
              !(surface?.busy || fx.busy) &&
              updateDelay('feedback', defaultDelaySettings(selected).feedback)
            "
            >{{ feedbackDraft ?? Math.round(delay.feedback * 100) }}%</output
          >
          <input
            type="range"
            data-delay-feedback
            min="0"
            max="80"
            :value="feedbackDraft ?? Math.round(delay.feedback * 100)"
            :disabled="surface?.busy || fx.busy"
            @input="feedbackDraft = ($event.target as HTMLInputElement).valueAsNumber"
            @change="
              updateDelay('feedback', ($event.target as HTMLInputElement).valueAsNumber / 100)
            "
            @dblclick="updateDelay('feedback', defaultDelaySettings(selected).feedback)"
            @wheel.prevent.stop="wheelFeedback"
            @keydown.home.prevent="updateDelay('feedback', defaultDelaySettings(selected).feedback)"
          />
        </label>
      </div>
      <label v-if="!liveSurface"
        >{{ t('mixtape.studio.fxMix') }}
        <output @dblclick="!(surface?.busy || fx.busy) && adjustSettings({ mix: 1 })"
          >{{ mix }}%</output
        >
        <input
          type="range"
          min="0"
          max="100"
          :value="mix"
          :disabled="surface?.busy || fx.busy"
          @input="mixDraft = ($event.target as HTMLInputElement).valueAsNumber"
          @change="changeMix"
          @dblclick="adjustSettings({ mix: 1 })"
          @wheel.prevent.stop="wheelMix"
          @keydown.home.prevent="adjustSettings({ mix: 1 })"
        />
      </label>
      <div class="reset-row">
        <MixtapeFxBands
          :effect="selected"
          :bands="settings.bands ?? 7"
          :disabled="surface?.busy || fx.busy"
          @change="adjustSettings({ bands: $event })"
        />
        <button
          type="button"
          data-fx-reset
          :disabled="surface?.busy || fx.busy || !fx.active.includes(selected)"
          @click="apply({ ...range, curve: undefined, scratch: undefined })"
        >
          {{ t(scratch ? 'mixtape.studio.scratchReset' : 'mixtape.studio.fxReset') }}
        </button>
      </div>
      <div v-if="!surface?.recording" class="fav-row">
        <button
          ref="presetToggle"
          type="button"
          data-fx-presets
          :aria-expanded="presets"
          :disabled="surface?.busy || fx.busy"
          @click="presets = !presets"
        >
          {{ t('mixtape.studio.fxPresets') }}
        </button>
        <BubbleBoxTrigger
          tag="button"
          :title="t(favorites[selected] ? 'mixtape.studio.fxForget' : 'mixtape.studio.fxRemember')"
          :aria-label="
            t(favorites[selected] ? 'mixtape.studio.fxForget' : 'mixtape.studio.fxRemember')
          "
          type="button"
          data-fx-favorite
          :aria-pressed="!!favorites[selected]"
          @click="favorite(selected)"
        >
          {{ favorites[selected] ? '★' : '☆' }}
        </BubbleBoxTrigger>
        <button
          v-if="favorites[selected]"
          data-fx-apply
          type="button"
          :disabled="surface?.busy || fx.busy"
          @click="applyPreset(favorites[selected], lengths[selected])"
        >
          {{ t('mixtape.studio.fxApply') }}
        </button>
      </div>
      <span v-if="error" role="alert">{{ t('mixtape.studio.transitionFxError') }}</span>
    </div>
  </div>
</template>
<style scoped src="./MixtapeStudioFxEditor.css"></style>
