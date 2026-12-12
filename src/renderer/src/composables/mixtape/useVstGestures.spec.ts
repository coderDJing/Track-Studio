// pnpm exec vitest run useVstGestures
import { computed, ref, shallowRef } from 'vue'
import { it, expect } from 'vitest'
import { useVstGestures } from './useVstGestures'
import {
  vstValue,
  VST_MIX_ID,
  type VstSlot,
  type VstPoint,
  type VstParam,
  type VstLane
} from '@shared/mixtapeVst'

function rack(record = true) {
  const saved: VstLane[][] = []
  const states: (string | undefined)[] = []
  const armed = ref(record)
  const params = shallowRef<VstParam[]>(
    [0, 1, 2, VST_MIX_ID].map((id) => ({
      id,
      name: 'Parameter ' + id,
      unit: '',
      steps: id === 1 ? 4 : 0,
      value: id === VST_MIX_ID ? 1 : 0.25,
      default: 0.25,
      automate: id !== 2
    }))
  )
  const t = ref(1)
  const slot = computed<VstSlot>(() => ({
    id: 'one',
    uid: 'a'.repeat(32),
    name: 'Gain',
    bypass: false,
    mix: 1,
    lanes: [
      {
        id: 0,
        points: [
          [0, 0],
          [5, 1]
        ]
      },
      { id: 2, points: [[0, 0.55]] }
    ]
  }))
  const gestures = useVstGestures(
    {
      param: computed(() => params.value[0]),
      parameters: params,
      slot,
      cursor: computed(() => t.value),
      traces: ref(new Map<number, VstPoint[]>()),
      timeline: computed(() => ({ snap: { sourceDurationSec: 20 } })),
      change: async (patch) => {
        states.push(patch.state)
        if (patch.lanes) saved.push(patch.lanes)
        return true
      }
    },
    armed
  )
  return { saved, gestures, t, states }
}
const update = { state: 'patch', edits: [], closed: false, record: false }
it('keeps opaque state with its associated edit and drops cancelled takes', async () => {
  const normal = rack(false)
  normal.gestures.input(0.2)
  await normal.gestures.lift([0], update)
  expect(normal.states).toEqual(['patch'])
  expect(normal.saved).toHaveLength(1)
  const rec = rack()
  rec.gestures.input(0.1)
  rec.gestures.finish(false, update)
  expect(rec.states).toEqual([])
  rec.gestures.input(0.4)
  rec.gestures.finish(true, update)
  expect(rec.states).toEqual(['patch'])
  expect(rec.saved).toHaveLength(1)
})
it('records both axes of an editor gesture in one operation including overlapping touches', () => {
  const { saved, gestures: g, t } = rack()
  g.input(0.8, 0)
  t.value = 1.5
  g.input(0.42, 1)
  g.input(0.8, 2)
  t.value = 2
  g.lift([0])
  t.value = 3
  g.input(0.84, 1)
  g.lift([1])
  expect(saved).toHaveLength(0)
  expect(g.finish(true)).toEqual([1, 3])
  expect(saved).toHaveLength(1)
  const read = (id: number, at: number) => vstValue(saved[0].find((l) => l.id === id)!.points, at)
  expect(read(0, 1.5)).toBe(0.8)
  expect(read(0, 3)).toBeCloseTo(0.6)
  expect(read(1, 1.5)).toBe(0.5)
  expect(read(1, 3)).toBe(0.75)
  expect(read(2, 2)).toBe(0.55)
})
it('preserves a held wet value when a new gesture sample arrives on the playhead tick', () => {
  const { saved, gestures: g, t } = rack()
  g.input(0.35, VST_MIX_ID)
  for (const sec of [1.1, 1.2, 1.3, 1.4]) {
    t.value = sec
    g.capture()
  }
  g.input(0.9, VST_MIX_ID)
  g.input(0.6, 0)
  g.finish(true)
  expect(saved).toHaveLength(1)
  const wet = saved[0].find((l) => l.id === VST_MIX_ID)!.points
  expect(vstValue(wet, 1.29)).toBeCloseTo(0.35)
  expect(vstValue(wet, 1.4)).toBeCloseTo(0.9)
  expect(vstValue(wet, 1.6)).toBe(1)
  expect(vstValue(saved[0].find((l) => l.id === 0)!.points, 1.4)).toBe(0.6)
})
it('discards every captured lane on cancellation', () => {
  const { saved, gestures: g } = rack()
  g.input(0.5, 0)
  g.input(1, 1)
  g.lift([0])
  g.finish(false)
  expect(g.down.value.size).toBe(0)
  expect(g.finish(true)).toBeUndefined()
  expect(saved).toHaveLength(0)
})
it('commits a non-recording drag on release and preserves other automation', async () => {
  const { saved, gestures: g } = rack(false)
  g.input(0.16)
  g.input(0.62)
  expect(saved).toHaveLength(0)
  await g.lift([0])
  expect(saved[0]).toContainEqual({
    id: 0,
    points: [
      [0, 0],
      [1, 0.62],
      [5, 1]
    ]
  })
  expect(saved[0]).toContainEqual({ id: 2, points: [[0, 0.55]] })
})
