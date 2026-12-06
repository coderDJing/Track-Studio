import { beforeEach, expect, it, vi } from 'vitest'
import type { AutomationChange } from '../shared/mixtapeTransitionMove'

const rows = vi.hoisted(() => new Map<string, string>())
vi.mock('./libraryDb', () => ({
  getLibraryDb: () => ({
    prepare: () => ({
      get: (_project: string, id: string) => {
        const info = rows.get(id)
        return info === undefined ? undefined : { info_json: info }
      },
      run: (info: string, _project: string, id: string) => rows.set(id, info)
    }),
    transaction: (action: () => void) => action
  }),
  isSqliteRow: (data: unknown) => !!data && typeof data === 'object' && !Array.isArray(data)
}))

import { saveTransitionMove } from './mixtapeTransitionMoveDb'

const original = [
  { sec: 0, gain: 1 },
  { sec: 16, gain: 1 }
]
const curves: AutomationChange[] = [
  {
    id: 'A',
    field: 'lowEnvelope',
    before: [],
    after: [
      { sec: 0, gain: 1 },
      { sec: 16, gain: 0.0001 }
    ]
  },
  {
    id: 'B',
    field: 'volumeEnvelope',
    before: original,
    after: [
      { sec: 0, gain: 0.0001 },
      { sec: 16, gain: 1 }
    ]
  }
]

beforeEach(() => {
  rows.clear()
  rows.set('A', JSON.stringify({ title: 'A' }))
  rows.set('B', JSON.stringify({ title: 'B', volumeEnvelope: original }))
})

it('creates missing curves and undoes a preset across both tracks in one write', () => {
  saveTransitionMove({ playlistId: 'demo', changes: curves })
  expect(JSON.parse(rows.get('A')!).lowEnvelope).toEqual(curves[0].after)
  expect(JSON.parse(rows.get('B')!).volumeEnvelope).toEqual(curves[1].after)

  const reverse = curves.map((entry) => ({ ...entry, before: entry.after, after: entry.before }))
  saveTransitionMove({ playlistId: 'demo', changes: reverse })
  expect(JSON.parse(rows.get('A')!).lowEnvelope).toBeUndefined()
  expect(JSON.parse(rows.get('B')!).volumeEnvelope).toEqual(original)
})

it('detects a conflicting envelope before persisting any lane of a preset', () => {
  const previous = new Map(rows)
  const stale = { ...curves[1], before: [] }
  expect(() => saveTransitionMove({ playlistId: 'demo', changes: [curves[0], stale] })).toThrow(
    'MIXTAPE_TRANSITION_CHANGED'
  )
  expect(rows).toEqual(previous)
})
