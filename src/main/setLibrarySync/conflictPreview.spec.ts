import { expect, it } from 'vitest'
import {
  emptySetSnapshot,
  SET_SYNC_ROOT,
  type SetSyncItem,
  type SetSyncNode
} from '../../shared/setLibrarySync'
import { previewSetConflicts } from './conflictPreview'

it('renders side-specific names and locations for moves, edits and deletions', () => {
  const folder: SetSyncNode = {
    id: 'folder',
    parentId: SET_SYNC_ROOT,
    name: 'Live',
    type: 'dir',
    order: null
  }
  const set: SetSyncNode = {
    id: 'set',
    parentId: folder.id,
    name: 'Friday',
    type: 'setList',
    order: 0
  }
  const asset = { size: 4096, sha256: 'a'.repeat(64) }
  const item: SetSyncItem = {
    id: 'track',
    playlistId: set.id,
    audio: asset,
    analysis: asset,
    waveform: null,
    blockId: 'pair-1',
    order: 1,
    createdAtMs: 1,
    fileName: 'Track.wav'
  }
  const second: SetSyncItem = {
    ...item,
    id: 'track-2',
    order: 2,
    fileName: 'Peak.wav'
  }
  const local = { ...emptySetSnapshot(), nodes: [folder, set], items: [item, second] }
  const base = { ...local, nodes: [{ ...set, parentId: SET_SYNC_ROOT }] }
  const cloud = {
    ...emptySetSnapshot(),
    nodes: [{ ...set, name: 'Saturday', parentId: SET_SYNC_ROOT }],
    items: [{ ...item, blockId: null }]
  }
  expect(
    previewSetConflicts(
      [
        { id: set.id, name: set.name, field: 'parentId', local: folder.id, cloud: SET_SYNC_ROOT },
        { id: second.id, name: second.fileName, field: 'entity', local: second, cloud: null },
        { id: second.id, name: second.fileName, field: 'analysis', local: asset, cloud: null },
        { id: item.id, name: item.fileName, field: 'blockId', local: 'pair-1', cloud: null },
        { id: folder.id, name: folder.name, field: 'children', local: folder, cloud: null }
      ],
      base,
      local,
      cloud
    )
  ).toEqual([
    expect.objectContaining({
      local: { location: '', value: { kind: 'text', text: 'Live' } },
      cloud: { location: '', value: { kind: 'root' } }
    }),
    expect.objectContaining({
      local: { location: 'Live / Friday', value: { kind: 'text', text: 'Peak.wav' } },
      cloud: { location: '', value: { kind: 'removed' } }
    }),
    expect.objectContaining({
      local: {
        location: 'Live / Friday',
        value: { kind: 'asset', size: 4096, fingerprint: 'aaaaaaaa' }
      },
      cloud: { location: '', value: { kind: 'removed' } }
    }),
    expect.objectContaining({
      local: {
        location: 'Live / Friday',
        value: { kind: 'text', text: 'Track.wav → Peak.wav' }
      },
      cloud: { location: 'Saturday', value: { kind: 'empty' } }
    }),
    expect.objectContaining({
      local: { location: '', value: { kind: 'text', text: 'Live' } },
      cloud: { location: '', value: { kind: 'absent' } }
    })
  ])
})
