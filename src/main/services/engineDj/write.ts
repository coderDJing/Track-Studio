import { mainFilePathKey } from '../../filePathComparison'
import fs from 'node:fs/promises'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type {
  PioneerUsbWriteRequest,
  PioneerUsbWriteSummary
} from '../../../shared/pioneerUsbWrite'
import type {
  PioneerUsbSongEditRequest,
  PioneerUsbSongEditResult
} from '../../../shared/pioneerUsbEditing'
import { engineDatabasePath, inside, readLibrary } from './database'
import { ordered, resolveAudio } from './library'
import { editPerformance, replacePerformanceCues } from './performance'
import { hashPioneerHistoryEntries } from '../pioneerDeviceLibrary/usbHistoryWrite'
import { usbFileHash } from '../pioneerDeviceLibrary/usbWriteFiles'

export type EngineSongChange = {
  request: PioneerUsbSongEditRequest
  result: PioneerUsbSongEditResult
}

type Entry = { id: number; next: number; local: number | null }
function members(db: DatabaseSync, id: number) {
  return ordered(
    db
      .prepare(
        `SELECT e.id,e.nextEntityId AS next,t.id AS local
    FROM PlaylistEntity e LEFT JOIN Track t ON
    CASE WHEN e.databaseUuid=(SELECT uuid FROM Information) THEN t.id=e.trackId
      ELSE t.originDatabaseUuid=e.databaseUuid AND t.originTrackId=e.trackId END
    WHERE e.listId=?`
      )
      .all(id) as Entry[]
  )
}

function updateMembers(
  db: DatabaseSync,
  id: number,
  ids: number[],
  kind: 'reorder' | 'remove-from-playlist' | 'add-to-playlist'
) {
  const entries = members(db, id)
  const byTrack = new Map(entries.map((e) => [e.local, e.id]))
  const selected = new Set(ids)
  if (
    !ids.length ||
    selected.size !== ids.length ||
    byTrack.size !== entries.length ||
    byTrack.has(null)
  )
    throw new Error('歌单包含重复或失效记录')
  const track = db.prepare('SELECT originDatabaseUuid,originTrackId FROM Track WHERE id=?')
  let order: number[] = []
  if (kind === 'reorder') {
    if (entries.length !== ids.length || ids.some((n) => !byTrack.has(n)))
      throw new Error('歌单成员已变化，请刷新')
    order = ids.map((n) => byTrack.get(n)!)
  } else if (kind === 'add-to-playlist') {
    order = entries.map((e) => e.id)
    const insert = db.prepare(
      'INSERT INTO PlaylistEntity(listId,trackId,databaseUuid,nextEntityId,membershipReference) VALUES(?,?,?,0,0)'
    )
    for (const n of ids) {
      const source = track.get(n)
      if (!source?.originDatabaseUuid || !source.originTrackId)
        throw new Error('找不到曲目的来源记录')
      if (!byTrack.has(n))
        order.push(
          Number(insert.run(id, source.originTrackId, source.originDatabaseUuid).lastInsertRowid)
        )
    }
  } else {
    if (ids.some((n) => !byTrack.has(n))) throw new Error('曲目已移出歌单')
    const remove = db.prepare('DELETE FROM PlaylistEntity WHERE listId=? AND id=?')
    for (const n of ids) remove.run(id, byTrack.get(n)!)
    order = entries.filter((e) => !selected.has(e.local!)).map((e) => e.id)
  }
  const update = db.prepare('UPDATE PlaylistEntity SET nextEntityId=? WHERE listId=? AND id=?')
  order.forEach((n, index) => update.run(order[index + 1] || 0, id, n))
  db.prepare("UPDATE Playlist SET lastEditTime=strftime('%s','now') WHERE id=?").run(id)
  if (
    members(db, id)
      .map((e) => e.id)
      .join() !== order.join()
  )
    throw new Error('歌单顺序回读失败')
}

export async function stageEngineWrite(
  root: string,
  request: PioneerUsbWriteRequest,
  stage: string,
  remember: (file: string) => Promise<string | null>,
  song?: EngineSongChange
) {
  const op = request.operation
  if (op.kind === 'edit-tree' || op.kind === 'manage-library')
    throw new Error('Engine DJ 不支持此操作')
  const target = engineDatabasePath(root, op.kind === 'delete-history' ? 'hm.db' : 'm.db')
  const hash = await remember(target)
  if (!hash) throw new Error('未找到 Engine DJ 设备曲库')
  const main = engineDatabasePath(root)
  if ((await remember(main)) === null) throw new Error('缺少 Engine DJ 主曲库')
  if (
    request.usbUuid &&
    readLibrary(root, (db) => db.prepare('SELECT uuid FROM Information').get()?.uuid) !==
      request.usbUuid
  )
    throw new Error('Engine DJ 设备已更换，请重新选择')
  for (const suffix of ['-wal', '-shm', '-journal']) {
    if (
      (await remember(target + suffix)) &&
      (suffix === '-shm' || (await fs.stat(target + suffix)).size > 0)
    )
      throw new Error('Engine DJ 仍有活动事务，请在 Engine DJ 中正常弹出设备后重试')
  }
  const staged = path.join(stage, 'engine.db')
  await fs.copyFile(target, staged)
  if ((await usbFileHash(staged)) !== hash) throw new Error('复制期间 Engine DJ 曲库已变化')
  const db = new DatabaseSync(staged)
  const deletions: string[] = []
  const summary: PioneerUsbWriteSummary = {
    libraries: ['engineLibrary'],
    changedFileCount: 1,
    deletedFiles: [],
    deletedTrackCount: 0,
    preservedSharedFileCount: 0
  }
  try {
    db.exec(
      'PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA recursive_triggers=ON; BEGIN IMMEDIATE'
    )
    const version = db
      .prepare('SELECT schemaVersionMajor,schemaVersionMinor,schemaVersionPatch FROM Information')
      .get()
    const schemaVersion = [
      version?.schemaVersionMajor,
      version?.schemaVersionMinor,
      version?.schemaVersionPatch
    ].join('.')
    if (
      ![
        '2.18.0',
        '2.20.1',
        '2.20.2',
        '2.20.3',
        '2.21.0',
        '2.21.1',
        '2.21.2',
        '3.0.0',
        '3.0.1',
        '3.0.2'
      ].includes(schemaVersion)
    )
      throw new Error('此 Engine DJ 曲库版本暂不支持写入')
    if (song) {
      const { source, filePath, edit } = song.request
      const row = db.prepare('SELECT path FROM Track WHERE id=?').get(source.trackId)
      if (
        !row ||
        mainFilePathKey(resolveAudio(root, String(row.path)).filePath) !== mainFilePathKey(filePath)
      )
        throw new Error('设备曲目已变化')
      const runtime = editPerformance(db, source.trackId, edit)
      if (edit.kind === 'shift-grid' || edit.kind === 'replace-grid')
        song.result.rekordboxGridEntries = runtime.rekordboxGridEntries
      else if (edit.kind !== 'set-key' && edit.kind !== 'set-energy-comment')
        Object.assign(song.result, { hotCues: runtime.hotCues, memoryCues: runtime.memoryCues })
    } else if (
      op.kind === 'shift-grid' ||
      op.kind === 'set-key' ||
      op.kind === 'set-energy-comment'
    ) {
      editPerformance(db, op.trackId, op)
    } else if (op.kind === 'set-cues') {
      replacePerformanceCues(db, op)
    } else if (op.kind === 'delete-history') {
      const session = db
        .prepare('SELECT title FROM Historylist WHERE id=? AND coalesce(isDeleted,0)=0')
        .get(op.historyId)
      const entries = db
        .prepare('SELECT trackId FROM HistorylistEntity WHERE listId=? ORDER BY startTime,id')
        .all(op.historyId)
        .map((e, i) => ({ trackId: Number(e.trackId), entryIndex: i + 1 }))
      if (
        !session ||
        String(session.title || '').trim() !== op.expectedName ||
        (op.expectedEntriesHash && hashPioneerHistoryEntries(entries) !== op.expectedEntriesHash)
      )
        throw new Error('演出历史已变化，请刷新')
      db.prepare("UPDATE Historylist SET isDeleted=1,editTime=strftime('%s','now') WHERE id=?").run(
        op.historyId
      )
      summary.deletedHistory = { name: op.expectedName, trackCount: entries.length }
    } else {
      if (
        'playlistId' in op &&
        !db.prepare('SELECT id FROM Playlist WHERE id=?').get(op.playlistId)
      )
        throw new Error('找不到 Engine DJ 歌单')
      if (op.kind === 'delete-tracks' || op.kind === 'delete-playlist') {
        let ids = op.kind === 'delete-tracks' ? op.trackIds : []
        if (op.kind === 'delete-playlist') {
          if (db.prepare('SELECT id FROM Playlist WHERE parentListId=? LIMIT 1').get(op.playlistId))
            throw new Error('此歌单包含子歌单，请先整理子歌单')
          const entries = members(db, op.playlistId)
          db.prepare('DELETE FROM Playlist WHERE id=?').run(op.playlistId)
          if (op.deleteExclusiveTracks) {
            const retained = new Set(
              db
                .prepare('SELECT trackId FROM PreparelistEntity')
                .all()
                .map((e) => Number(e.trackId))
            )
            for (const row of db.prepare('SELECT DISTINCT listId FROM PlaylistEntity').all())
              for (const e of members(db, Number(row.listId))) if (e.local) retained.add(e.local)
            ids = entries.flatMap((e) => (e.local && !retained.has(e.local) ? [e.local] : []))
          }
        }
        const files = new Set<string>()
        const uuid = String(db.prepare('SELECT uuid FROM Information').get()?.uuid || '')
        for (const id of new Set(ids)) {
          const track = db
            .prepare('SELECT path,originTrackId,originDatabaseUuid FROM Track WHERE id=?')
            .get(id)
          if (!track) throw new Error('曲目已变化，请刷新')
          const audio = resolveAudio(root, String(track.path))
          if (audio.filePath && !audio.fileMissing) {
            const stored = path.resolve(
              root,
              'Engine Library',
              String(track.path).replace(/\\/g, '/')
            )
            if (path.relative(stored, audio.filePath)) summary.preservedSharedFileCount++
            else files.add(audio.filePath)
          }
          if (/^[a-f0-9-]{36}$/i.test(uuid)) {
            const overview = path.join(path.dirname(target), 'OverviewData', uuid, id + '.rgb')
            if (await remember(overview)) deletions.push(overview)
          }
          db.prepare(
            'DELETE FROM PlaylistEntity WHERE (trackId=? AND databaseUuid=(SELECT uuid FROM Information)) OR (trackId=? AND databaseUuid=?)'
          ).run(id, track.originTrackId, track.originDatabaseUuid)
          db.prepare('DELETE FROM Track WHERE id=?').run(id)
          summary.deletedTrackCount++
        }
        if (files.size) {
          const shared = new Set(
            db
              .prepare('SELECT path FROM Track')
              .all()
              .map((t) => resolveAudio(root, String(t.path)).filePath.toLowerCase())
          )
          // Other Engine databases and co-located rekordbox libraries can independently own audio.
          const pioneer = ['export.pdb', 'exportLibrary.db']
          const mixed = (
            await Promise.all(
              pioneer.map((n) => remember(path.join(root, 'PIONEER', 'rekordbox', n)))
            )
          ).some(Boolean)
          for (const name of ['hm.db', 'sm.db', 'stm.db'] as const) {
            const other = engineDatabasePath(root, name)
            if (!(await remember(other))) continue
            for (const suffix of ['-wal', '-journal']) await remember(other + suffix)
            for (const file of readLibrary(
              root,
              (otherDb) =>
                otherDb
                  .prepare('SELECT path FROM Track')
                  .all()
                  .map((t) => resolveAudio(root, String(t.path)).filePath.toLowerCase()),
              name
            ))
              shared.add(file)
          }
          for (const file of files) {
            if (
              mixed ||
              shared.has(file.toLowerCase()) ||
              !inside(path.join(root, 'Engine Library', 'Music'), file)
            )
              summary.preservedSharedFileCount++
            else deletions.push(file)
          }
          summary.deletedTrackFilePaths = [...files]
        }
      } else if (op.kind === 'set-track-attributes') {
        throw new Error('Engine DJ U 盘暂不支持直接修改曲目评分或颜色标签')
      } else updateMembers(db, op.playlistId, op.trackIds, op.kind)
    }
    summary.deletedFiles = deletions.map((file) => path.relative(root, file))
    if (
      db.prepare('PRAGMA foreign_key_check').get() ||
      db.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok'
    )
      throw new Error('Engine DJ 曲库完整性校验失败')
    db.exec('COMMIT')
  } finally {
    db.close()
  }
  return { replacements: [{ target, staged }], deletions, summary }
}
