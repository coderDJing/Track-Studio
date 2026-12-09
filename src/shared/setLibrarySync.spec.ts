import { describe, expect, it } from 'vitest'
import {
  emptySetSnapshot,
  mergeSetSnapshots,
  SET_SYNC_ROOT,
  type SetSyncItem,
  type SetSyncNode
} from './setLibrarySync'
import { parseSetSnapshot } from '../main/setLibrarySync/validation'

const folder = '11111111-1111-4111-8111-111111111111'
const list = '22222222-2222-4222-8222-222222222222'
const row = '33333333-3333-4333-8333-333333333333'
const second = '44444444-4444-4444-8444-444444444444'
const asset = { sha256: 'a'.repeat(64), size: 10 }
const node = (
  id = list,
  parentId = SET_SYNC_ROOT,
  type: 'dir' | 'setList' = 'setList'
): SetSyncNode => ({ id, parentId, name: 'SET', type, order: 1 })
const item = (id = row): SetSyncItem => ({
  id,
  playlistId: list,
  order: 1,
  createdAtMs: 10,
  fileName: 'a.mp3',
  audio: asset,
  analysis: asset,
  waveform: null,
  analysisLocked: false,
  blockId: null
})
const snapshot = (nodes = [node()], items = [item()]) => ({ ...emptySetSnapshot(), nodes, items })

describe('SET library three-way sync', () => {
  it('preserves duplicate rows while sharing the same audio', () => {
    const local = snapshot([node()], [item(), { ...item(second), order: 2 }])
    const merged = mergeSetSnapshots(emptySetSnapshot(), local, emptySetSnapshot())
    expect(merged.snapshot.items.map((i) => i.id)).toEqual([row, second])
    expect(merged.conflicts).toEqual([])
  })
  it('combines an independent reorder with remote analysis edits', () => {
    const base = snapshot()
    const local = snapshot([node()], [{ ...item(), order: 3 }])
    const cloud = snapshot(
      [node()],
      [{ ...item(), analysis: { ...asset, sha256: 'b'.repeat(64) } }]
    )
    const result = mergeSetSnapshots(base, local, cloud)
    expect(result.conflicts).toEqual([])
    expect(result.snapshot.items[0]).toMatchObject({ order: 3, analysis: cloud.items[0].analysis })
  })
  it('detects delete versus edit without silently dropping the local version', () => {
    const result = mergeSetSnapshots(
      snapshot(),
      snapshot([node()], []),
      snapshot([node()], [{ ...item(), order: 3 }])
    )
    expect(result.conflicts).toHaveLength(1)
    expect(result.conflicts[0].local).toBeNull()
    const resolved = mergeSetSnapshots(
      snapshot(),
      snapshot([node()], []),
      snapshot([node()], [{ ...item(), order: 3 }]),
      'local'
    )
    expect(resolved.snapshot.items).toEqual([])
  })
  it('keeps the audio, its name and its analysis together when one side replaces the file', () => {
    const base = snapshot()
    const local = snapshot(
      [node()],
      [
        {
          ...item(),
          fileName: 'replacement.mp3',
          audio: { sha256: 'b'.repeat(64), size: 20 },
          analysis: { sha256: 'c'.repeat(64), size: 30 },
          waveform: { sha256: 'd'.repeat(64), size: 40 }
        }
      ]
    )
    const cloud = snapshot(
      [node()],
      [
        {
          ...item(),
          order: 4,
          analysis: { sha256: 'e'.repeat(64), size: 50 }
        }
      ]
    )
    const pending = mergeSetSnapshots(base, local, cloud)
    expect(pending.conflicts.map(({ field }) => field)).toEqual(['audio'])
    expect(mergeSetSnapshots(base, local, cloud, 'local').snapshot.items[0]).toEqual({
      ...local.items[0],
      order: 4
    })
    expect(mergeSetSnapshots(base, local, cloud, 'cloud').snapshot.items[0]).toEqual(cloud.items[0])
  })
  it('applies a remote deletion after the local copy has joined', () => {
    const result = mergeSetSnapshots(snapshot(), snapshot(), emptySetSnapshot())
    expect(result.conflicts).toEqual([])
    expect(result.snapshot.items).toEqual([])
    expect(result.snapshot.nodes).toEqual([])
  })
  it('preserves independently created same-name playlists with stable names', () => {
    const a = mergeSetSnapshots(
      emptySetSnapshot(),
      snapshot([node()], []),
      snapshot([node(second)], [])
    )
    const b = mergeSetSnapshots(
      emptySetSnapshot(),
      snapshot([node(second)], []),
      snapshot([node()], [])
    )
    expect(a.snapshot).toEqual(b.snapshot)
    expect(new Set(a.snapshot.nodes.map((n) => n.name)).size).toBe(2)
    expect(() => parseSetSnapshot(a.snapshot)).not.toThrow()
  })
  it('requires a choice when an ancestor deletion races with a child addition', () => {
    const base = snapshot([node(folder, SET_SYNC_ROOT, 'dir')], [])
    const cloud = snapshot([node(folder, SET_SYNC_ROOT, 'dir'), node(list, folder)], [item()])
    const result = mergeSetSnapshots(base, emptySetSnapshot(), cloud)
    expect(result.conflicts.some((c) => c.field === 'children')).toBe(true)
    expect(() => parseSetSnapshot(result.snapshot)).not.toThrow()
    const deleted = mergeSetSnapshots(base, emptySetSnapshot(), cloud, 'local')
    expect(() => parseSetSnapshot(deleted.snapshot)).not.toThrow()
    expect(deleted.snapshot.items).toEqual([])
  })
  it('rejects traversal, cycles and unsafe cloud names before filesystem writes', () => {
    expect(() => parseSetSnapshot(snapshot([{ ...node(), name: '..' }]))).toThrow()
    expect(() => parseSetSnapshot(snapshot([{ ...node(), parentId: list }]))).toThrow()
    expect(() => parseSetSnapshot(snapshot([{ ...node(), name: 'CON.mp3' }]))).toThrow()
  })
  it('detects cycles formed by independent moves on two devices', () => {
    const base = snapshot(
      [
        node(folder, SET_SYNC_ROOT, 'dir'),
        { ...node(second, SET_SYNC_ROOT, 'dir'), name: 'Other' }
      ],
      []
    )
    const local = {
      ...base,
      nodes: base.nodes.map((n) => (n.id === folder ? { ...n, parentId: second } : n))
    }
    const cloud = {
      ...base,
      nodes: base.nodes.map((n) => (n.id === second ? { ...n, parentId: folder } : n))
    }
    expect(mergeSetSnapshots(base, local, cloud).conflicts).toHaveLength(2)
    expect(() =>
      parseSetSnapshot(mergeSetSnapshots(base, local, cloud, 'local').snapshot)
    ).not.toThrow()
    expect(() =>
      parseSetSnapshot(mergeSetSnapshots(base, local, cloud, 'cloud').snapshot)
    ).not.toThrow()
  })
})

it('reserves existing sibling names before creating a unique name for a duplicate', () => {
  const reserved = { ...node(row), name: `SET (${second})` }
  const local = snapshot([node(), reserved], [])
  const cloud = snapshot([node(second)], [])
  const result = mergeSetSnapshots(emptySetSnapshot(), local, cloud)
  expect(result.snapshot.nodes.find(({ id }) => id === row)?.name).toBe(reserved.name)
  expect(result.snapshot.nodes.find(({ id }) => id === second)?.name).toBe(`SET (${second}-2)`)
  expect(mergeSetSnapshots(emptySetSnapshot(), cloud, local).snapshot).toEqual(result.snapshot)
  expect(() => parseSetSnapshot(result.snapshot)).not.toThrow()
})

it('disambiguates Unicode-equivalent sibling names within the generated filename budget', () => {
  const name = '歌'.repeat(80) + 'é'
  const local = snapshot([{ ...node(), name }], [])
  const cloud = snapshot([{ ...node(second), name: name.normalize('NFD') }], [])
  const result = mergeSetSnapshots(emptySetSnapshot(), local, cloud)
  const generated = result.snapshot.nodes.find(({ id }) => id === second)!.name
  expect(generated.endsWith(` (${second})`)).toBe(true)
  expect(new TextEncoder().encode(generated).length).toBeLessThanOrEqual(255)
  expect(() => parseSetSnapshot(result.snapshot)).not.toThrow()
})

it('keeps a moved folder and track at their selected locations when their targets were deleted', () => {
  const oldFolder = { ...node(folder, SET_SYNC_ROOT, 'dir'), name: 'Folder being removed' }
  const movedFolder = { ...node(second, SET_SYNC_ROOT, 'dir'), name: 'Folder being moved' }
  const targetList = { ...node(row, folder), name: 'Target' }
  const track = { ...item('55555555-5555-4555-8555-555555555555'), order: 1 }
  const base = snapshot([oldFolder, movedFolder, node(), targetList], [track])
  const local = snapshot([movedFolder, node()], [track])
  const cloud = snapshot(
    [oldFolder, { ...movedFolder, name: 'Renamed', parentId: folder }, node(), targetList],
    [{ ...track, playlistId: targetList.id, order: 5 }]
  )

  expect(mergeSetSnapshots(base, local, cloud).conflicts.map(({ id }) => id)).toContain(folder)
  const result = mergeSetSnapshots(base, local, cloud, 'local')
  expect(result.snapshot.nodes).toEqual([node(), { ...movedFolder, name: 'Renamed' }])
  expect(result.snapshot.items).toEqual([{ ...track, order: 5 }])
  expect(() => parseSetSnapshot(result.snapshot)).not.toThrow()
})

it('restores an ancestor when resolving a cycle returns a folder to that ancestor', () => {
  const ancestor = { ...node(row, SET_SYNC_ROOT, 'dir'), name: 'Ancestor' }
  const a = { ...node(folder, row, 'dir'), name: 'A' }
  const b = { ...node(second, SET_SYNC_ROOT, 'dir'), name: 'B' }
  const base = snapshot([ancestor, a, b], [])
  const local = snapshot([{ ...a, parentId: second }, b], [])
  const cloud = snapshot([ancestor, a, { ...b, parentId: folder }], [])
  const result = mergeSetSnapshots(base, local, cloud, 'cloud')

  expect(result.conflicts.map(({ field }) => field)).toEqual(['parentId', 'parentId'])
  expect(result.snapshot.nodes).toContainEqual(ancestor)
  expect(result.snapshot.nodes).toContainEqual(a)
  expect(() => parseSetSnapshot(result.snapshot)).not.toThrow()
})

it('keeps a newly added folder after resolving the concurrent moves that formed a cycle', () => {
  const a = { ...node(folder, SET_SYNC_ROOT, 'dir'), name: 'A' }
  const b = { ...node(second, SET_SYNC_ROOT, 'dir'), name: 'B' }
  const added = { ...node(row, second, 'dir'), name: 'New folder' }
  const base = snapshot([a, b], [])
  const local = snapshot([{ ...a, parentId: row }, b, added], [])
  const cloud = snapshot([a, { ...b, parentId: folder }], [])
  const result = mergeSetSnapshots(base, local, cloud, 'cloud')

  expect(result.conflicts.some(({ field }) => field === 'parentId')).toBe(true)
  expect(result.snapshot.nodes).toContainEqual(added)
  expect(() => parseSetSnapshot(result.snapshot)).not.toThrow()
})

it('merges order blocks, normalizes legacy items without blockId, and dissolves split or single-item blocks', () => {
  const third = '55555555-5555-4555-8555-555555555555'
  const legacyItem = (id: string, order: number) => {
    const raw = { ...item(id), order } as Record<string, unknown>
    delete raw.blockId
    return raw as unknown as SetSyncItem
  }
  const base = snapshot([node()], [legacyItem(row, 1), legacyItem(second, 2), legacyItem(third, 3)])
  expect(parseSetSnapshot(base).items.map((i) => i.blockId)).toEqual([null, null, null])

  const lockedLocal = snapshot(
    [node()],
    [
      { ...item(row), order: 1, blockId: 'block-pair' },
      { ...item(second), order: 2, blockId: 'block-pair' },
      { ...item(third), order: 3, blockId: null }
    ]
  )
  const remoteAnalysis = snapshot(
    [node()],
    [
      legacyItem(row, 1),
      legacyItem(second, 2),
      { ...item(third), order: 3, analysis: { ...asset, sha256: 'b'.repeat(64) } }
    ]
  )
  const merged = mergeSetSnapshots(base, lockedLocal, remoteAnalysis)
  expect(merged.conflicts).toEqual([])
  expect(merged.snapshot.items.map((i) => i.blockId)).toEqual(['block-pair', 'block-pair', null])

  // Remote inserts or moves a track between the two locked members -> block dissolves automatically.
  const splitCloud = snapshot(
    [node()],
    [
      { ...item(row), order: 1, blockId: null },
      { ...item(second), order: 3, blockId: null },
      { ...item(third), order: 2, blockId: null }
    ]
  )
  const split = mergeSetSnapshots(base, lockedLocal, splitCloud)
  expect(split.conflicts).toEqual([])
  expect(split.snapshot.items.map((i) => i.blockId)).toEqual([null, null, null])

  // Remote deletes one member of a 2-track block -> remaining single member dissolves automatically.
  const shrunk = mergeSetSnapshots(
    lockedLocal,
    lockedLocal,
    snapshot(
      [node()],
      [
        { ...item(second), order: 2, blockId: 'block-pair' },
        { ...item(third), order: 3, blockId: null }
      ]
    )
  )
  expect(shrunk.conflicts).toEqual([])
  expect(shrunk.snapshot.items.map((i) => i.blockId)).toEqual([null, null])

  // Conflicting block assignments on the same track pause for user choice.
  const cloudRelocked = snapshot(
    [node()],
    [
      { ...item(row), order: 1, blockId: null },
      { ...item(second), order: 2, blockId: 'block-other' },
      { ...item(third), order: 3, blockId: 'block-other' }
    ]
  )
  const conflicted = mergeSetSnapshots(base, lockedLocal, cloudRelocked)
  expect(conflicted.conflicts.map(({ id, field }) => `${id}:${field}`)).toEqual([
    `${second}:blockId`
  ])
  expect(
    mergeSetSnapshots(base, lockedLocal, cloudRelocked, 'local').snapshot.items.map(
      (i) => i.blockId
    )
  ).toEqual(['block-pair', 'block-pair', null])
  expect(
    mergeSetSnapshots(base, lockedLocal, cloudRelocked, 'cloud').snapshot.items.map(
      (i) => i.blockId
    )
  ).toEqual([null, 'block-other', 'block-other'])
})
