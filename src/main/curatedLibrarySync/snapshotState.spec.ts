import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import store from '../store'
import { closeLibraryDb, initLibraryDb } from '../libraryDb'
import {
  forgetCuratedLibrarySyncJoinState,
  LIBRARY_SETTING_META_KEYS,
  readCuratedLibrarySyncLastCloudIds,
  setCuratedLibrarySyncLastAppliedRevision
} from '../librarySettingsDb'
import {
  loadAppliedSnapshot,
  persistAppliedSnapshot,
  pullSnapshotFromBaseline
} from './snapshotState'
import type { CuratedLibrarySyncSnapshot } from '../../shared/curatedLibrarySync'

vi.mock('@electron-toolkit/utils', () => ({ is: { dev: false } }))
const snapshot = (revision: number): CuratedLibrarySyncSnapshot => ({
  protocolVersion: 1,
  revision,
  snapshotReady: true,
  full: true,
  nodes: [],
  files: [],
  tombstones: []
})
let root: string
const previous = store.databaseDir
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-sync-state-'))
  await fs.mkdir(path.join(root, 'library'))
  store.databaseDir = root
})
afterEach(async () => {
  closeLibraryDb()
  store.databaseDir = previous
  await fs.rm(root, { recursive: true, force: true })
})

it('rolls back revision, local IDs and snapshot together on a write failure', () => {
  persistAppliedSnapshot(snapshot(1), { nodes: [], files: [{ fileId: 'old' }] })
  initLibraryDb(root)!.exec(`CREATE TEMP TRIGGER fail_snapshot BEFORE UPDATE ON meta
    WHEN NEW.key = '${LIBRARY_SETTING_META_KEYS.lastSnapshot}'
    BEGIN SELECT RAISE(ABORT,'snapshot write failed'); END`)
  expect(() => persistAppliedSnapshot(snapshot(2))).toThrow('snapshot write failed')
  expect(() => forgetCuratedLibrarySyncJoinState()).toThrow('snapshot write failed')
  expect(loadAppliedSnapshot()).toEqual(snapshot(1))
  expect(readCuratedLibrarySyncLastCloudIds()?.files).toEqual(['old'])
})

it('repairs a mismatched legacy cursor using a full pull before resuming incremental pulls', async () => {
  persistAppliedSnapshot(snapshot(1))
  setCuratedLibrarySyncLastAppliedRevision(2)
  const pull = vi
    .fn()
    .mockResolvedValueOnce(snapshot(2))
    .mockResolvedValueOnce({ ...snapshot(3), full: false })
  expect(loadAppliedSnapshot()).toBeNull()
  persistAppliedSnapshot(await pullSnapshotFromBaseline(loadAppliedSnapshot(), pull))
  expect(await pullSnapshotFromBaseline(loadAppliedSnapshot(), pull)).toEqual(snapshot(3))
  expect(pull.mock.calls).toEqual([[null], [2]])
})

it('rejects a partial reply when a full snapshot is required', async () => {
  const pull = vi.fn().mockResolvedValue({ ...snapshot(3), full: false })
  await expect(pullSnapshotFromBaseline(null, pull)).rejects.toThrow('FULL_SNAPSHOT_REQUIRED')
})
