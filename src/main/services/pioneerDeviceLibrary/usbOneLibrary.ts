import { orderedUsbEntries, resolveUsbRemoval, usbMemberPermutation } from './usbPlaylistMembers'
import type { UsbLibraryMutation, UsbLibrarySnapshot } from './usbWriteModel'
import {
  assertUsbOneLibraryStagedCopy,
  checkpointUsbOneLibraryWal,
  enableUsbOneLibraryWal,
  openUsbOneLibraryDatabase,
  quoteUsbSqlIdentifier,
  requireUsbOneLibraryColumns,
  usbOneLibraryRows,
  usbOneLibrarySchema,
  validateUsbOneLibraryIntegrity,
  type UsbOneLibraryColumn,
  type UsbOneLibraryDatabase
} from './usbOneLibraryConnection'
import { replaceUsbOneLibraryCues } from './usbOneLibraryCues'
import {
  isUsbOneLibraryAnlzCueProfile,
  readUsbOneLibraryBankCueIds,
  readUsbOneLibraryDeletedBankCueIds
} from './usbOneLibraryCueProfile'
import { resolvePioneerUsbKeyAssignment, type UsbKeyTableRow } from './usbKeyResolution'
import { upsertFrkbEnergyCommentTag } from '../../../shared/djFrkbAnalysis'
import { isValidTrackColorId, isValidTrackRating } from '../../../shared/trackAttributes'

const baseColumns: Record<string, string[]> = {
  content: ['content_id', 'path', 'analysisDataFilePath', 'image_id'],
  image: ['image_id', 'path'],
  playlist: ['playlist_id', 'sequenceNo', 'name', 'attribute', 'playlist_id_parent'],
  playlist_content: ['playlist_id', 'content_id', 'sequenceNo'],
  property: ['numberOfContents']
}

function imageReferences(db: UsbOneLibraryDatabase, schema: Map<string, UsbOneLibraryColumn[]>) {
  const references: { table: string; column: string }[] = []
  for (const [table, columns] of schema) {
    if (table === 'image') continue
    const keys = usbOneLibraryRows(db, `PRAGMA foreign_key_list(${quoteUsbSqlIdentifier(table)})`)
    const names = new Set(
      columns.filter((column) => /^image_id(?:_|$)/i.test(column.name)).map((column) => column.name)
    )
    keys.filter((key) => key.table === 'image').forEach((key) => names.add(String(key.from)))
    names.forEach((column) => references.push({ table, column }))
  }
  return references
}

function protectedArtwork(
  db: UsbOneLibraryDatabase,
  schema: Map<string, UsbOneLibraryColumn[]>
): string[] {
  const paths = new Set<string>()
  for (const { table, column } of imageReferences(db, schema)) {
    if (table === 'content') continue
    usbOneLibraryRows(
      db,
      `SELECT DISTINCT i.path FROM image i INNER JOIN
      ${quoteUsbSqlIdentifier(table)} r ON r.${quoteUsbSqlIdentifier(column)} = i.image_id`
    ).forEach((row) => {
      if (typeof row.path === 'string' && row.path) paths.add(row.path)
    })
  }
  return [...paths].sort()
}

function pruneDeletedTrackArtwork(
  db: UsbOneLibraryDatabase,
  schema: Map<string, UsbOneLibraryColumn[]>,
  candidatePaths: Set<string>
): void {
  const pathKey = (value: unknown) =>
    String(value ?? '')
      .replace(/\\/g, '/')
      .toLowerCase()
  const references = imageReferences(db, schema)
  const candidates = usbOneLibraryRows(db, 'SELECT image_id, path FROM image').filter((row) =>
    candidatePaths.has(pathKey(row.path))
  )
  const checks = references.map(({ table, column }) =>
    db.prepare(
      `SELECT 1 AS used FROM ${quoteUsbSqlIdentifier(table)} WHERE ${quoteUsbSqlIdentifier(column)} = ? LIMIT 1`
    )
  )
  const remove = db.prepare('DELETE FROM image WHERE image_id = ?')
  for (const row of candidates) {
    if (checks.every((check) => !check.get(row.image_id))) remove.run(row.image_id)
  }
}

function validateReferences(
  db: UsbOneLibraryDatabase,
  schema: Map<string, UsbOneLibraryColumn[]>
): void {
  const references: [string, string, string, string][] = [
    ['cue', 'content_id', 'content', 'content_id'],
    ['history_content', 'content_id', 'content', 'content_id'],
    ['myTag_content', 'content_id', 'content', 'content_id'],
    ['recommendedLike', 'content_id_1', 'content', 'content_id'],
    ['recommendedLike', 'content_id_2', 'content', 'content_id'],
    ['hotCueBankList_cue', 'cue_id', 'cue', 'cue_id']
  ]
  for (const [table, column, target, key] of references) {
    if (!schema.has(table)) continue
    requireUsbOneLibraryColumns(schema, table, [column])
    requireUsbOneLibraryColumns(schema, target, [key])
    const orphans = db
      .prepare(
        `SELECT r.* FROM ${quoteUsbSqlIdentifier(table)} r
      LEFT JOIN ${quoteUsbSqlIdentifier(target)} t ON r.${quoteUsbSqlIdentifier(column)} = t.${quoteUsbSqlIdentifier(key)}
      WHERE r.${quoteUsbSqlIdentifier(column)} IS NOT NULL AND t.${quoteUsbSqlIdentifier(key)} IS NULL`
      )
      .all()
    const deletedBanks =
      table === 'cue' && orphans.length
        ? readUsbOneLibraryDeletedBankCueIds(db, schema)
        : new Set<number>()
    if (orphans.some((row) => !deletedBanks.has(Number(row.cue_id))))
      throw new Error(`OneLibrary 存在悬空引用: ${table}.${column}`)
  }
}

const integer = (value: unknown, label: string, allowZero = false): number => {
  const id = Number(value)
  if (!Number.isInteger(id) || id < (allowZero ? 0 : 1) || id > 0xffffffff) {
    throw new Error(`OneLibrary ${label} 无效`)
  }
  return id
}

function readSnapshot(db: UsbOneLibraryDatabase): UsbLibrarySnapshot {
  const schema = usbOneLibrarySchema(db)
  for (const [table, columns] of Object.entries(baseColumns)) {
    requireUsbOneLibraryColumns(schema, table, columns)
  }
  validateReferences(db, schema)
  // 从整个 content 表读取，不能依赖歌单成员，否则会遗漏“全部曲目”中的独立歌曲。
  const tracks = usbOneLibraryRows(
    db,
    `SELECT c.content_id, c.path, c.analysisDataFilePath,
    i.path AS artworkPath FROM content c LEFT JOIN image i ON i.image_id = c.image_id
    ORDER BY c.content_id`
  ).map((row) => ({
    id: integer(row.content_id, 'content_id'),
    filePath: String(row.path ?? ''),
    analyzePath: String(row.analysisDataFilePath ?? ''),
    artworkPath: String(row.artworkPath ?? '')
  }))
  const playlists = usbOneLibraryRows(
    db,
    'SELECT * FROM playlist ORDER BY sequenceNo, playlist_id'
  ).map((row) => {
    if (row.attribute !== 0 && row.attribute !== 1) {
      throw new Error('检测到未知 OneLibrary 歌单 attribute，拒绝修改')
    }
    return {
      id: integer(row.playlist_id, 'playlist_id'),
      parentId:
        row.playlist_id_parent == null
          ? 0
          : integer(row.playlist_id_parent, 'playlist_id_parent', true),
      name: String(row.name ?? ''),
      isFolder: row.attribute === 1
    }
  })
  const entries = usbOneLibraryRows(
    db,
    'SELECT * FROM playlist_content ORDER BY playlist_id, sequenceNo, content_id'
  ).map((row) => ({
    playlistId: integer(row.playlist_id, 'playlist_content.playlist_id'),
    trackId: integer(row.content_id, 'playlist_content.content_id'),
    entryIndex: integer(row.sequenceNo, 'playlist_content.sequenceNo', true)
  }))
  const trackIds = new Set(tracks.map((track) => track.id))
  const nodes = new Map(playlists.map((playlist) => [playlist.id, playlist]))
  if (
    entries.some(
      (entry) =>
        !trackIds.has(entry.trackId) ||
        !nodes.has(entry.playlistId) ||
        nodes.get(entry.playlistId)!.isFolder
    )
  ) {
    throw new Error('OneLibrary 含有悬空/文件夹歌单成员引用')
  }
  for (const playlist of playlists) {
    const seen = new Set<number>([playlist.id])
    let parent = playlist.parentId
    while (parent) {
      const node = nodes.get(parent)
      if (!node || !node.isFolder || seen.has(parent))
        throw new Error('OneLibrary 歌单树存在悬空、环或非文件夹父节点')
      seen.add(parent)
      parent = node.parentId
    }
  }
  const bankTracks =
    schema.has('hotCueBankList_cue') && schema.has('cue')
      ? usbOneLibraryRows(
          db,
          `SELECT DISTINCT q.content_id FROM hotCueBankList_cue r
      INNER JOIN cue q ON q.cue_id = r.cue_id
      INNER JOIN content c ON c.content_id = q.content_id`
        ).map((row) => Number(row.content_id))
      : []
  return {
    tracks,
    playlists,
    entries,
    protectedArtworkPaths: protectedArtwork(db, schema),
    ...(bankTracks.length ? { protectedTrackIds: bankTracks } : {})
  }
}

export function readUsbOneLibrarySnapshot(databasePath: string): UsbLibrarySnapshot {
  const db = openUsbOneLibraryDatabase(databasePath, true)
  try {
    validateUsbOneLibraryIntegrity(db)
    return readSnapshot(db)
  } finally {
    db.close()
  }
}

// Include unreferenced image rows left by an older import. Deleting a file
// still listed in the other dictionary would create a dangling image.
export function readUsbOneLibraryArtworkPaths(databasePath: string): string[] {
  const db = openUsbOneLibraryDatabase(databasePath, true)
  try {
    return usbOneLibraryRows(db, 'SELECT path FROM image').map((row) => String(row.path ?? ''))
  } finally {
    db.close()
  }
}

function uniqueIds(ids: number[], label: string): number[] {
  ids.forEach((id) => integer(id, label))
  if (new Set(ids).size !== ids.length) throw new Error(`${label} 存在重复 ID`)
  return ids
}

function orderedMembers(db: UsbOneLibraryDatabase, playlistId: number) {
  const rows = usbOneLibraryRows(
    db,
    'SELECT content_id,sequenceNo FROM playlist_content WHERE playlist_id = ? ORDER BY sequenceNo',
    playlistId
  )
  return orderedUsbEntries(
    rows.map((row) => ({
      playlistId,
      trackId: integer(row.content_id, 'content_id'),
      entryIndex: integer(row.sequenceNo, 'sequenceNo', true)
    })),
    playlistId
  )
}

function setMemberOrder(
  db: UsbOneLibraryDatabase,
  playlistId: number,
  ids?: number[],
  positional = false
): void {
  const rows = orderedMembers(db, playlistId)
  const current = rows.map((row) => row.trackId)
  const order = usbMemberPermutation(
    current,
    ids ?? current,
    '排序必须包含目标歌单的全部成员，不能增加或丢失曲目'
  )
  const dense = rows.every((row, i) => row.entryIndex === i + 1)
  if (dense && order.every((index, i) => index === i)) return
  // The three-column export stores one row per position. Reordering substitutes
  // the track at that position, preserving rowids even across interleaved lists.
  if (ids && positional && dense) {
    const change = db.prepare(
      'UPDATE playlist_content SET content_id = ? WHERE playlist_id = ? AND sequenceNo = ? AND content_id = ?'
    )
    for (const [index, id] of ids.entries()) {
      if (id === current[index]) continue
      if (change.run(id, playlistId, index + 1, current[index]).changes !== 1)
        throw new Error('歌单成员位置已变化')
    }
    return
  }
  // A schema with per-occurrence metadata must move that metadata with the song.
  // First evacuate all positions to keep the UNIQUE constraint valid throughout.
  const base = (rows.at(-1)?.entryIndex ?? 0) + rows.length + 1
  if (!Number.isSafeInteger(base + rows.length)) throw new Error('歌单顺序序号溢出')
  const update = db.prepare(
    'UPDATE playlist_content SET sequenceNo = ? WHERE playlist_id = ? AND sequenceNo = ?'
  )
  const move = (from: number, to: number) => {
    if (update.run(to, playlistId, from).changes !== 1) throw new Error('歌单成员位置已变化')
  }
  order.forEach((index, i) => move(rows[index].entryIndex, base + i))
  order.forEach((_, i) => move(base + i, i + 1))
}

const deletionReferences: Record<string, string[]> = {
  playlist_content: ['content_id'],
  history_content: ['content_id'],
  myTag_content: ['content_id'],
  cue: ['content_id'],
  recommendedLike: ['content_id_1', 'content_id_2']
}

function deleteTracks(
  db: UsbOneLibraryDatabase,
  schema: Map<string, UsbOneLibraryColumn[]>,
  ids: number[]
): void {
  if (!ids.length) return
  const candidateArtworkPaths = new Set<string>()
  for (const id of ids) {
    usbOneLibraryRows(
      db,
      `SELECT i.path FROM image i INNER JOIN content c ON c.image_id = i.image_id
      WHERE c.content_id = ?`,
      id
    ).forEach((row) => {
      if (row.path) candidateArtworkPaths.add(String(row.path).replace(/\\/g, '/').toLowerCase())
    })
  }
  for (const [table, columns] of schema) {
    const references = columns.filter((column) => /^content_id(?:_\d+)?$/i.test(column.name))
    if (table !== 'content' && references.length && !deletionReferences[table]) {
      throw new Error(`检测到未支持的 OneLibrary 曲目引用表 ${table}，拒绝删除`)
    }
    const foreignKeys = usbOneLibraryRows(
      db,
      `PRAGMA foreign_key_list(${quoteUsbSqlIdentifier(table)})`
    )
    if (
      table !== 'content' &&
      foreignKeys.some((key) => key.table === 'content') &&
      !deletionReferences[table]
    ) {
      throw new Error(`检测到未支持的 OneLibrary 曲目外键 ${table}，拒绝删除`)
    }
  }
  if (schema.has('hotCueBankList_cue') && schema.has('cue')) {
    requireUsbOneLibraryColumns(schema, 'hotCueBankList_cue', ['cue_id'])
    requireUsbOneLibraryColumns(schema, 'cue', ['cue_id', 'content_id'])
    const remove = db.prepare(`DELETE FROM hotCueBankList_cue WHERE cue_id IN
      (SELECT cue_id FROM cue WHERE content_id = ?)`)
    ids.forEach((id) => remove.run(id))
  }
  for (const [table, references] of Object.entries(deletionReferences)) {
    if (!schema.has(table)) continue
    requireUsbOneLibraryColumns(schema, table, references)
    const remove = db.prepare(
      `DELETE FROM ${quoteUsbSqlIdentifier(table)} WHERE ${references.map((name) => `${quoteUsbSqlIdentifier(name)} = ?`).join(' OR ')}`
    )
    ids.forEach((id) => remove.run(...references.map(() => id)))
  }
  const remove = db.prepare('DELETE FROM content WHERE content_id = ?')
  ids.forEach((id) => remove.run(id))
  pruneDeletedTrackArtwork(db, schema, candidateArtworkPaths)
  db.prepare('UPDATE property SET numberOfContents = (SELECT COUNT(*) FROM content)').run()
}

export function readUsbOneLibraryKeys(databasePath: string): UsbKeyTableRow[] {
  const db = openUsbOneLibraryDatabase(databasePath, true)
  try {
    const schema = usbOneLibrarySchema(db)
    if (!schema.has('key')) return []
    requireUsbOneLibraryColumns(schema, 'key', ['key_id', 'name'])
    return usbOneLibraryRows(db, 'SELECT key_id, name FROM key')
      .map((row) => ({ id: Number(row.key_id), name: String(row.name || '') }))
      .filter((row) => Number.isInteger(row.id) && row.id > 0)
  } finally {
    db.close()
  }
}

export function mutateUsbOneLibraryCopy(
  databasePath: string,
  mutation: UsbLibraryMutation,
  rootPath: string
): void {
  assertUsbOneLibraryStagedCopy(databasePath, rootPath)
  const changesLibrary = Boolean(
    mutation.removals.length ||
    mutation.additions.length ||
    mutation.reorders.length ||
    mutation.deleteTrackIds.length ||
    mutation.deletePlaylistIds.length ||
    mutation.keyUpdates.length ||
    mutation.commentUpdates.length ||
    mutation.attributeUpdates.length
  )
  // Playlist edits already require a writable private copy. Reuse that connection
  // for validation and mutation instead of deriving the SQLCipher key twice.
  const readonly = !changesLibrary
  let db = openUsbOneLibraryDatabase(databasePath, readonly)
  try {
    validateUsbOneLibraryIntegrity(db)
    const schema = usbOneLibrarySchema(db)
    const snapshot = readSnapshot(db)
    if (!changesLibrary && !mutation.cueUpdates.length && !mutation.gridUpdates.length) return
    // 在删除之前锁定保存方式；已识别 Bank List SQL 标点独立于普通歌曲 ANLZ 标点。
    const bankCueIds = readUsbOneLibraryBankCueIds(db, schema)
    const anlzOnlyAnalysis = isUsbOneLibraryAnlzCueProfile(db, schema, bankCueIds)
    const tracks = new Set(snapshot.tracks.map((track) => track.id))
    const playlists = new Map(snapshot.playlists.map((playlist) => [playlist.id, playlist]))
    const assertTracks = (ids: number[]) => {
      uniqueIds(ids, 'trackId')
      if (ids.some((id) => !tracks.has(id))) throw new Error('OneLibrary 中未找到目标曲目')
    }
    const assertPlaylist = (id: number) => {
      integer(id, 'playlistId')
      const node = playlists.get(id)
      if (!node || node.isFolder) throw new Error('OneLibrary 中未找到可编辑的普通歌单')
    }
    const deletedPlaylists = new Set(uniqueIds(mutation.deletePlaylistIds, 'deletePlaylistIds'))
    assertTracks(mutation.deleteTrackIds)
    for (const id of deletedPlaylists) {
      if (!playlists.has(id)) throw new Error('OneLibrary 中未找到要删除的歌单')
    }
    if (
      snapshot.playlists.some(
        (node) => deletedPlaylists.has(node.parentId) && !deletedPlaylists.has(node.id)
      )
    ) {
      throw new Error('删除文件夹时必须包含其所有子歌单')
    }
    for (const change of [...mutation.removals, ...mutation.additions, ...mutation.reorders]) {
      assertPlaylist(change.playlistId)
      assertTracks(
        mutation.additions.includes(change) ? change.trackIds : [...new Set(change.trackIds)]
      )
      if (
        deletedPlaylists.has(change.playlistId) ||
        change.trackIds.some((id) => mutation.deleteTrackIds.includes(id))
      ) {
        throw new Error('歌单变更与删除操作冲突')
      }
    }
    for (const change of [
      ...mutation.cueUpdates,
      ...mutation.gridUpdates,
      ...mutation.keyUpdates,
      ...mutation.commentUpdates,
      ...mutation.attributeUpdates
    ]) {
      assertTracks([change.trackId])
      if (mutation.deleteTrackIds.includes(change.trackId))
        throw new Error('标点/网格/调性/备注/评分颜色变更与曲目删除冲突')
    }
    for (const change of mutation.gridUpdates) {
      if (!Number.isSafeInteger(change.offsetMs) || Math.abs(change.offsetMs) > 60000) {
        throw new Error('网格平移量必须是 ±60000 范围内的整数毫秒')
      }
    }
    if (mutation.cueUpdates.length && !anlzOnlyAnalysis)
      requireUsbOneLibraryColumns(schema, 'content', ['hasModified', 'cueUpdateCount'])
    if (mutation.gridUpdates.length && !anlzOnlyAnalysis)
      requireUsbOneLibraryColumns(schema, 'content', ['hasModified', 'analysisDataUpdateCount'])
    // An ANLZ-only cue profile still stores ordinary track attributes in SQL.
    // Use the same predicate that decides whether the connection is writable.
    const onlyAnlzChanges =
      anlzOnlyAnalysis &&
      !changesLibrary &&
      !mutation.gridUpdates.some((change) => change.bpm100 !== undefined)
    if (onlyAnlzChanges) {
      // 已观测的空 SQL Cue profile 直接编辑标点或网格只改变 ANLZ。
      // 保持只读连接，避免 BEGIN IMMEDIATE 或 journal_mode 切换改写加密数据库文件。
      for (const change of mutation.cueUpdates)
        replaceUsbOneLibraryCues(
          db,
          schema,
          change.trackId,
          change.hotCues,
          change.memoryCues,
          true,
          bankCueIds
        )
      validateUsbOneLibraryIntegrity(db)
      return
    }
    if (readonly) {
      const writableDb = openUsbOneLibraryDatabase(databasePath, false)
      db.close()
      db = writableDb
    }
    db.transaction(() => {
      const changedPlaylists = new Set<number>()
      for (const change of mutation.removals) {
        const current = orderedMembers(db, change.playlistId)
        const remove = db.prepare(
          'DELETE FROM playlist_content WHERE playlist_id = ? AND content_id = ? AND sequenceNo = ?'
        )
        for (const row of resolveUsbRemoval(current, change)) {
          if (remove.run(change.playlistId, row.trackId, row.entryIndex).changes !== 1)
            throw new Error('歌单成员位置已变化')
        }
        changedPlaylists.add(change.playlistId)
      }
      for (const change of mutation.additions) {
        const current = orderedMembers(db, change.playlistId)
        const members = new Set(current.map((row) => row.trackId))
        const additions = change.trackIds.filter((id) => !members.has(id))
        const unknownRequired = schema
          .get('playlist_content')!
          .filter(
            (column) =>
              !baseColumns.playlist_content.includes(column.name) &&
              column.notnull &&
              column.dflt_value == null
          )
        if (additions.length && unknownRequired.length)
          throw new Error('歌单成员表有未知的必填字段，拒绝增加')
        let sequence = Number(
          db
            .prepare<unknown[], { value: number }>(
              'SELECT COALESCE(MAX(sequenceNo), 0) AS value FROM playlist_content WHERE playlist_id = ?'
            )
            .get(change.playlistId)!.value
        )
        const add = db.prepare(
          'INSERT INTO playlist_content (playlist_id, content_id, sequenceNo) VALUES (?, ?, ?)'
        )
        additions.forEach((id) => add.run(change.playlistId, id, ++sequence))
        changedPlaylists.add(change.playlistId)
      }
      if (mutation.reorders.length) {
        const columns = schema.get('playlist_content')!
        const positional =
          columns.length === baseColumns.playlist_content.length &&
          columns.every((col) => !col.pk) &&
          usbOneLibraryRows(db, "PRAGMA index_list('playlist_content')").every((idx) => !idx.unique)
        for (const change of mutation.reorders)
          setMemberOrder(db, change.playlistId, change.trackIds, positional)
      }
      const removePlaylistEntries = db.prepare('DELETE FROM playlist_content WHERE playlist_id = ?')
      const removePlaylist = db.prepare('DELETE FROM playlist WHERE playlist_id = ?')
      const remaining = new Set(deletedPlaylists)
      while (remaining.size) {
        const leaves = [...remaining].filter(
          (id) => !snapshot.playlists.some((node) => node.parentId === id && remaining.has(node.id))
        )
        if (!leaves.length) throw new Error('OneLibrary 删除歌单树存在环')
        for (const id of leaves) {
          removePlaylistEntries.run(id)
          removePlaylist.run(id)
          remaining.delete(id)
        }
      }
      const deletedTracks = new Set(mutation.deleteTrackIds)
      if (deletedPlaylists.size) {
        const parents = new Set(
          snapshot.playlists.filter((r) => deletedPlaylists.has(r.id)).map((r) => r.parentId)
        )
        const shift = db.prepare(
          'UPDATE playlist SET sequenceNo = ? WHERE playlist_id = ? AND sequenceNo <> ?'
        )
        // Folders use zero-based sibling positions. Song positions start at one.
        for (const parent of parents) {
          snapshot.playlists
            .filter((r) => r.parentId === parent && !deletedPlaylists.has(r.id))
            .forEach((row, position) => shift.run(position, row.id, position))
        }
      }
      snapshot.entries
        .filter(
          (entry) => deletedTracks.has(entry.trackId) && !deletedPlaylists.has(entry.playlistId)
        )
        .forEach((entry) => changedPlaylists.add(entry.playlistId))
      deleteTracks(db, schema, mutation.deleteTrackIds)
      changedPlaylists.forEach((id) => setMemberOrder(db, id))
      for (const change of mutation.cueUpdates)
        replaceUsbOneLibraryCues(
          db,
          schema,
          change.trackId,
          change.hotCues,
          change.memoryCues,
          anlzOnlyAnalysis,
          bankCueIds
        )
      const updateGrid =
        mutation.gridUpdates.length && !anlzOnlyAnalysis
          ? db.prepare(`UPDATE content SET hasModified = 1,
        analysisDataUpdateCount = COALESCE(analysisDataUpdateCount, 0) + 1 WHERE content_id = ?`)
          : null
      for (const change of mutation.gridUpdates) {
        if (change.offsetMs !== 0 || change.advanced) updateGrid?.run(change.trackId)
        if (change.bpm100 !== undefined) {
          requireUsbOneLibraryColumns(schema, 'content', ['bpmx100'])
          db.prepare('UPDATE content SET bpmx100 = ? WHERE content_id = ?').run(
            change.bpm100,
            change.trackId
          )
          if (
            !db
              .prepare('SELECT 1 FROM content WHERE content_id = ? AND bpmx100 = ?')
              .get(change.trackId, change.bpm100)
          )
            throw new Error('OneLibrary 网格 BPM 读回不一致')
        }
      }
      if (mutation.keyUpdates.length) {
        requireUsbOneLibraryColumns(schema, 'content', ['key_id'])
        requireUsbOneLibraryColumns(schema, 'key', ['key_id', 'name'])
        const unknownKeyRequired = (schema.get('key') || []).filter(
          (column) =>
            column.name !== 'key_id' &&
            column.name !== 'name' &&
            column.notnull &&
            column.dflt_value == null
        )
        const currentKeys: UsbKeyTableRow[] = usbOneLibraryRows(db, 'SELECT key_id, name FROM key')
          .map((row) => ({ id: Number(row.key_id), name: String(row.name || '') }))
          .filter((row) => Number.isInteger(row.id) && row.id > 0)
        const hasInfoCounters =
          (schema.get('content') || []).some((col) => col.name === 'hasModified') &&
          (schema.get('content') || []).some((col) => col.name === 'informationUpdateCount')
        const updateContentKey = hasInfoCounters
          ? db.prepare(
              `UPDATE content SET key_id = ?, hasModified = 1,
               informationUpdateCount = COALESCE(informationUpdateCount, 0) + 1
               WHERE content_id = ?`
            )
          : db.prepare('UPDATE content SET key_id = ? WHERE content_id = ?')
        for (const change of mutation.keyUpdates) {
          const assigned =
            change.keyId !== undefined && change.keyName
              ? { keyId: change.keyId, keyName: change.keyName }
              : resolvePioneerUsbKeyAssignment(change.key, currentKeys)
          const existing = currentKeys.find((item) => item.id === assigned.keyId)
          if (existing && existing.name !== assigned.keyName) {
            throw new Error('OneLibrary 调性 ID 与现有名称冲突')
          }
          if (!existing) {
            if (unknownKeyRequired.length) {
              throw new Error('OneLibrary 调性表有未知必填字段，拒绝新增调性')
            }
            db.prepare('INSERT INTO key (key_id, name) VALUES (?, ?)').run(
              assigned.keyId,
              assigned.keyName
            )
            currentKeys.push({ id: assigned.keyId, name: assigned.keyName })
          }
          updateContentKey.run(assigned.keyId, change.trackId)
          if (
            !db
              .prepare('SELECT 1 FROM content WHERE content_id = ? AND key_id = ?')
              .get(change.trackId, assigned.keyId)
          ) {
            throw new Error('OneLibrary 曲目调性读回不一致')
          }
        }
      }
      if (mutation.commentUpdates.length) {
        requireUsbOneLibraryColumns(schema, 'content', ['djComment'])
        const hasInfoCounters =
          (schema.get('content') || []).some((col) => col.name === 'hasModified') &&
          (schema.get('content') || []).some((col) => col.name === 'informationUpdateCount')
        const readCurrentComment = db.prepare<[number], { djComment?: unknown }>(
          'SELECT djComment FROM content WHERE content_id = ?'
        )
        const updateComment = hasInfoCounters
          ? db.prepare(
              `UPDATE content SET djComment = ?, hasModified = 1,
               informationUpdateCount = COALESCE(informationUpdateCount, 0) + 1
               WHERE content_id = ?`
            )
          : db.prepare('UPDATE content SET djComment = ? WHERE content_id = ?')
        for (const change of mutation.commentUpdates) {
          const row = readCurrentComment.get(change.trackId)
          const current = typeof row?.djComment === 'string' ? row.djComment : ''
          const nextComment = upsertFrkbEnergyCommentTag(current, change.commentTag)
          updateComment.run(nextComment, change.trackId)
          if (
            !db
              .prepare('SELECT 1 FROM content WHERE content_id = ? AND djComment = ?')
              .get(change.trackId, nextComment)
          ) {
            throw new Error('OneLibrary 曲目备注读回不一致')
          }
        }
      }
      if (mutation.attributeUpdates.length) {
        const needsRating = mutation.attributeUpdates.some((item) => item.rating !== undefined)
        const needsColor = mutation.attributeUpdates.some((item) => item.colorId !== undefined)
        const requiredCols = [
          ...(needsRating ? ['rating'] : []),
          ...(needsColor ? ['color_id'] : [])
        ]
        if (requiredCols.length) {
          requireUsbOneLibraryColumns(schema, 'content', requiredCols)
        }
        const contentCols = new Set((schema.get('content') || []).map((col) => col.name))
        const hasRatingCol = contentCols.has('rating')
        const hasColorCol = contentCols.has('color_id')
        const hasModifiedCol = contentCols.has('hasModified')
        const hasInfoCountCol = contentCols.has('informationUpdateCount')

        const definedColors = new Set<number>()
        if (schema.has('color')) {
          for (const row of usbOneLibraryRows(
            db,
            "SELECT color_id FROM color WHERE typeof(color_id) = 'integer' AND color_id BETWEEN 1 AND 8"
          )) {
            const id = Number(row.color_id)
            if (Number.isInteger(id) && id >= 1 && id <= 8) definedColors.add(id)
          }
        }

        const selectCols = [
          hasRatingCol ? 'COALESCE(rating, 0) AS rating' : '0 AS rating',
          hasColorCol ? 'COALESCE(color_id, 0) AS color_id' : '0 AS color_id',
          hasInfoCountCol ? 'informationUpdateCount' : '0 AS informationUpdateCount'
        ].join(', ')
        const readCurrent = db.prepare<
          [number],
          { rating?: unknown; color_id?: unknown; informationUpdateCount?: unknown }
        >(`SELECT ${selectCols} FROM content WHERE content_id = ?`)

        for (const change of mutation.attributeUpdates) {
          if (change.rating !== undefined && !isValidTrackRating(change.rating)) {
            throw new Error('评分超出有效范围（0-5）')
          }
          if (change.colorId !== undefined && !isValidTrackColorId(change.colorId)) {
            throw new Error('颜色标签编号超出有效范围（0-8）')
          }
          const current = readCurrent.get(change.trackId)
          if (!current) throw new Error('OneLibrary 中未找到目标曲目')
          const oldRating = Number(current.rating) || 0
          const oldColorId = Number(current.color_id) || 0
          const nextRating = change.rating !== undefined ? change.rating : oldRating
          const nextColorId = change.colorId !== undefined ? change.colorId : oldColorId
          if (nextColorId > 0 && definedColors.size > 0 && !definedColors.has(nextColorId)) {
            throw new Error('曲库缺少对应的颜色标签定义')
          }
          if (nextRating === oldRating && nextColorId === oldColorId) continue

          let nextInfoCount = 1
          if (hasInfoCountCol) {
            const rawCount = current.informationUpdateCount
            if (rawCount === null || rawCount === undefined || rawCount === '') {
              nextInfoCount = 1
            } else {
              const parsed = Number(rawCount)
              if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed >= 0x7fffffff) {
                throw new Error('OneLibrary 曲目更新计数无效')
              }
              nextInfoCount = parsed + 1
            }
          }

          const assignments: string[] = []
          const params: unknown[] = []
          if (hasRatingCol && (change.rating !== undefined || nextRating !== oldRating)) {
            assignments.push('rating = ?')
            params.push(nextRating)
          }
          if (hasColorCol && (change.colorId !== undefined || nextColorId !== oldColorId)) {
            assignments.push('color_id = ?')
            params.push(nextColorId)
          }
          if (hasModifiedCol) {
            assignments.push('hasModified = 1')
          }
          if (hasInfoCountCol) {
            assignments.push('informationUpdateCount = ?')
            params.push(nextInfoCount)
          }
          params.push(change.trackId)
          db.prepare(`UPDATE content SET ${assignments.join(', ')} WHERE content_id = ?`).run(
            ...params
          )

          const saved = readCurrent.get(change.trackId)
          if (
            !saved ||
            (hasRatingCol && Number(saved.rating) !== nextRating) ||
            (hasColorCol && Number(saved.color_id) !== nextColorId) ||
            (hasInfoCountCol && Number(saved.informationUpdateCount) !== nextInfoCount)
          ) {
            throw new Error('OneLibrary 曲目评分或颜色读回不一致')
          }
        }
      }
      readSnapshot(db)
      validateUsbOneLibraryIntegrity(db)
    }).immediate()
    // 旧 DELETE 库只有在实际提交改动后才切换，校验拒绝或重复编辑不能改动文件头。
    if (db.prepare('SELECT total_changes() AS changes').get()?.changes === 0) return
    enableUsbOneLibraryWal(db)
    checkpointUsbOneLibraryWal(db)
  } finally {
    db.close()
  }
}
