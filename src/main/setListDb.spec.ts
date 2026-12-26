// Run: pnpm exec vitest run src/main/setListDb.spec.ts
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerFilePathComparison } from './filePathComparison'
import type { SqliteDatabase } from './libraryDb'
import { applyLibraryDbSchema } from './libraryDbSchema'
import {
  listSetItemsByPlaylist,
  loadSetOrderBlocks,
  removeSetItemsByIds,
  removeSetItemsReturningPaths,
  reorderSetPlaylistItems
} from './setListDb'

vi.mock('./log', () => ({ log: { error: vi.fn() } }))
vi.mock('./libraryDb', () => ({
  getLibraryDb: () => db,
  isSqliteRow: (row: unknown) => !!row && typeof row === 'object'
}))

let db: SqliteDatabase

beforeEach(() => {
  db = new Database(':memory:')
  registerFilePathComparison(db)
  applyLibraryDbSchema(db, 0)
  db.exec(`
    INSERT INTO library_nodes (uuid, dir_name, node_type) VALUES ('set-1', 'Set 1', 'setList');
    INSERT INTO set_items (id, playlist_uuid, file_path, sort_order, created_at_ms)
    VALUES ('extra', 'set-1', 'extra.mp3', 1, 1),
           ('b1', 'set-1', 'b1.mp3', 2, 2),
           ('b2', 'set-1', 'b2.mp3', 3, 3),
           ('b3', 'set-1', 'b3.mp3', 4, 4),
           ('b4', 'set-1', 'b4.mp3', 5, 5);
    INSERT INTO set_order_blocks (playlist_uuid, block_id, item_id)
    VALUES ('set-1', 'block-1', 'b1'),
           ('set-1', 'block-1', 'b2'),
           ('set-1', 'block-1', 'b3'),
           ('set-1', 'block-1', 'b4');
  `)
})

afterEach(() => {
  db.close()
})

describe('reorderSetPlaylistItems', () => {
  const ids = ['extra', 'b1', 'b2', 'b3', 'b4']
  const order = () => listSetItemsByPlaylist('set-1').map((item) => item.id)

  it('writes only changed positions and rejects stale, missing or repeated IDs', () => {
    db.exec(`CREATE TRIGGER unchanged BEFORE UPDATE OF sort_order ON set_items
      WHEN OLD.sort_order = NEW.sort_order BEGIN SELECT RAISE(ABORT, 'redundant write'); END`)
    const moved = ['b1', 'extra', 'b2', 'b3', 'b4']
    expect(reorderSetPlaylistItems('set-1', moved, ids)).toBe(true)
    expect(reorderSetPlaylistItems('set-1', ids, ids)).toBe(false)
    expect(reorderSetPlaylistItems('set-1', ids.slice(1), moved)).toBe(false)
    expect(reorderSetPlaylistItems('set-1', ['extra', 'extra'])).toBe(false)
    expect(order()).toEqual(moved)
  })

  it('rolls back every moved position if any write fails', () => {
    db.exec(`CREATE TRIGGER fail BEFORE UPDATE OF sort_order ON set_items
      WHEN NEW.sort_order = 3 BEGIN SELECT RAISE(ABORT, 'order failed'); END`)
    expect(reorderSetPlaylistItems('set-1', [...ids.slice(1), 'extra'], ids)).toBe(false)
    expect(order()).toEqual(ids)
  })
})

describe('removeSetItemsByIds', () => {
  it('only returns paths actually removed and skips unchanged sequence numbers', () => {
    db.exec(`CREATE TRIGGER unchanged BEFORE UPDATE OF sort_order ON set_items
      WHEN OLD.sort_order = NEW.sort_order BEGIN SELECT RAISE(ABORT, 'redundant write'); END`)
    expect(removeSetItemsReturningPaths(['b3', ' b3 ', 'missing'])).toEqual(['b3.mp3'])
    expect(listSetItemsByPlaylist('set-1').at(-1)?.sortOrder).toBe(4)
  })

  it('rolls back the removal if order normalization fails', () => {
    db.exec(`CREATE TRIGGER fail BEFORE UPDATE OF sort_order ON set_items
      BEGIN SELECT RAISE(ABORT, 'order failed'); END`)
    expect(() => removeSetItemsReturningPaths(['b1'])).toThrow('order failed')
    expect(listSetItemsByPlaylist('set-1')).toHaveLength(5)
  })

  it('renormalizes sort_order to contiguous 1..N after deleting items from a SET playlist', () => {
    expect(removeSetItemsByIds(['b1', 'b2'])).toBe(2)

    expect(
      listSetItemsByPlaylist('set-1').map((item) => ({
        id: item.id,
        sortOrder: item.sortOrder
      }))
    ).toEqual([
      { id: 'extra', sortOrder: 1 },
      { id: 'b3', sortOrder: 2 },
      { id: 'b4', sortOrder: 3 }
    ])

    expect(loadSetOrderBlocks('set-1')).toEqual([{ id: 'block-1', itemIds: ['b3', 'b4'] }])
  })
})
