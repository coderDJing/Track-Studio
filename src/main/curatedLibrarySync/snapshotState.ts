import type { CuratedLibrarySyncSnapshot } from '../../shared/curatedLibrarySync'
import {
  getCuratedLibrarySyncLastAppliedRevision,
  readCuratedLibrarySyncLastSnapshot,
  setCuratedLibrarySyncLastAppliedRevision,
  withCuratedSyncStateTransaction,
  writeCuratedLibrarySyncLastCloudIds,
  writeCuratedLibrarySyncLastSnapshot,
  writeCuratedLibrarySyncPendingJoinMode
} from '../librarySettingsDb'
import {
  listPendingDeletedCuratedNodeIds,
  prunePendingDeletedCuratedNodes
} from './pendingDeletedNodes'
import { mergeCuratedLibrarySnapshot, parseCuratedLibrarySnapshot } from './snapshotMerge'

export const persistAppliedSnapshot = (
  snapshot: CuratedLibrarySyncSnapshot,
  local?: { files: Array<{ fileId: string }>; nodes: Array<{ uuid: string }> }
) => {
  if (snapshot.full === false) throw new Error('CURATED_SYNC_FULL_SNAPSHOT_REQUIRED')
  withCuratedSyncStateTransaction(() => {
    const pending = listPendingDeletedCuratedNodeIds()
    const rawLocalNodeIds = local
      ? local.nodes.map((node) => node.uuid)
      : snapshot.nodes.map((node) => node.uuid)
    setCuratedLibrarySyncLastAppliedRevision(snapshot.revision)
    writeCuratedLibrarySyncLastCloudIds({
      files: local
        ? local.files.map((file) => file.fileId)
        : snapshot.files.map((file) => file.fileId),
      nodes: rawLocalNodeIds.filter((uuid) => !pending.has(uuid)),
      materialized: true
    })
    writeCuratedLibrarySyncLastSnapshot({ ...snapshot, full: true })
    prunePendingDeletedCuratedNodes(
      new Set(snapshot.nodes.map((node) => node.uuid)),
      new Set(rawLocalNodeIds)
    )
    writeCuratedLibrarySyncPendingJoinMode(null)
  })
}

export function loadAppliedSnapshot(revision = getCuratedLibrarySyncLastAppliedRevision()) {
  if (revision === null) return null
  const cached = parseCuratedLibrarySnapshot(readCuratedLibrarySyncLastSnapshot())
  return cached && cached.full !== false && cached.revision === revision ? cached : null
}

export async function pullSnapshotFromBaseline(
  cached: CuratedLibrarySyncSnapshot | null,
  pull: (sinceRevision: number | null) => Promise<CuratedLibrarySyncSnapshot>
): Promise<CuratedLibrarySyncSnapshot> {
  const since = cached && cached.revision > 0 ? cached.revision : null
  const pulled = await pull(since)
  if (pulled.full !== false) return pulled
  if (since !== null && cached && pulled.revision >= since) {
    return mergeCuratedLibrarySnapshot(cached, pulled)
  }
  // 请求全量却只拿到增量，或请求期间云端版本回绕时，不能把残缺快照标记为已应用。
  const full = await pull(null)
  if (full.full === false) throw new Error('CURATED_SYNC_FULL_SNAPSHOT_REQUIRED')
  return full
}
