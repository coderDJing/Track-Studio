import { orderedUsbEntries, resolveUsbRemoval, usbMemberPermutation } from './usbPlaylistMembers'
import { UsbPdbContainer, type UsbPdbRow } from './usbPdbContainer'
import { isKnownUsbPdbSettingsTable, readUsbPdbExportMetadata } from './usbPdbSettings'
import { pruneUsbPdbBankTracks, readUsbPdbBanks } from './usbPdbBanks'
import {
  checkExtensionTracks,
  deviceText,
  rebuildPdbTrackRowWithOverrides
} from './usbDeviceGeneration'
import { resolvePioneerUsbKeyAssignment, type UsbKeyTableRow } from './usbKeyResolution'
import { upsertFrkbEnergyCommentTag } from '../../../shared/djFrkbAnalysis'
import { DJ_USB_MAX_COMMENT_LENGTH } from '../../../shared/djFrkbCommentTags'
import { isValidTrackColorId, isValidTrackRating } from '../../../shared/trackAttributes'
import type { UsbLibraryMutation, UsbLibrarySnapshot } from './usbWriteModel'

const TRACKS = 0
const KEYS = 5
const COLORS = 6
const TRACK_INFO_UPDATE_COUNT_SLOT = 2
const TRACK_COMMENT_SLOT = 16

const PDB_TRACK_STRING_SLOT_COUNT = 21

const rebuildPdbTrackRowWithStringSlot = (
  db: UsbPdbContainer,
  row: UsbPdbRow,
  slotIndex: number,
  nextValue: string
): Buffer =>
  rebuildPdbTrackRowWithOverrides(db, row, {
    stringSlots: new Map([[slotIndex, nextValue]])
  })
const PLAYLISTS = 7
const ENTRIES = 8
const HISTORY_ENTRIES = 12
const ARTWORK = 13

const requireInvariant = (condition: boolean, message: string): void => {
  if (!condition) throw new Error(`Cannot edit USB DeviceSQL database: ${message}`)
}

const uniqueIds = (ids: number[], field: string): Set<number> => {
  requireInvariant(
    ids.every((id) => Number.isInteger(id) && id > 0 && id <= 0xffffffff),
    `${field} contains invalid IDs`
  )
  const set = new Set(ids)
  requireInvariant(set.size === ids.length, `${field} contains duplicate IDs`)
  return set
}

export class UsbPdbEditor {
  private db: UsbPdbContainer

  constructor(bytes: Buffer) {
    this.db = new UsbPdbContainer(bytes)
    this.snapshot()
  }

  snapshot(): UsbLibrarySnapshot {
    return this.readSnapshot(this.db)
  }

  readArtworkPaths(): string[] {
    return this.db.rows(ARTWORK).map((row) => this.db.string(row, 4))
  }

  readKeys(): UsbKeyTableRow[] {
    if (!this.db.hasTable(KEYS)) return []
    return this.db.rows(KEYS).map((row) => ({
      id: this.db.u32(row, 0),
      name: this.db.string(row, 8)
    }))
  }

  private readSnapshot(db: UsbPdbContainer): UsbLibrarySnapshot {
    for (const table of [TRACKS, PLAYLISTS, ENTRIES]) {
      requireInvariant(db.hasTable(table), `required table ${table} missing`)
    }
    const artwork = new Map<number, string>()
    for (const row of db.rows(ARTWORK)) {
      const id = db.u32(row, 0)
      requireInvariant(id > 0 && !artwork.has(id), 'duplicate or zero artwork ID')
      artwork.set(id, db.string(row, 4))
    }
    const tracks = db.rows(TRACKS).map((row) => {
      db.requireRowBytes(row, 0, 0x88)
      requireInvariant(db.u16(row, 0) === 0x24, 'unsupported track row subtype')
      const artworkId = db.u32(row, 0x1c)
      requireInvariant(!artworkId || artwork.has(artworkId), 'track references missing artwork')
      const readTrackString = (slot: number): string => {
        const offset = db.u16(row, 0x5e + 2 * slot)
        requireInvariant(offset >= 0x88, 'track string points into fixed fields')
        return db.string(row, offset)
      }
      return {
        id: db.u32(row, 0x48),
        filePath: readTrackString(20),
        analyzePath: readTrackString(14),
        artworkPath: artwork.get(artworkId) ?? ''
      }
    })
    const trackIds = uniqueIds(
      tracks.map((track) => track.id),
      'track table'
    )
    const playlists = db.rows(PLAYLISTS).map((row) => ({
      id: db.u32(row, 12),
      parentId: db.u32(row, 0),
      name: db.string(row, 20),
      isFolder: db.u32(row, 16) !== 0
    }))
    uniqueIds(
      playlists.map((playlist) => playlist.id),
      'playlist table'
    )
    const playlistMap = new Map(playlists.map((playlist) => [playlist.id, playlist]))
    for (const playlist of playlists) {
      let parent = playlist.parentId
      const visited = new Set([playlist.id])
      while (parent) {
        const parentNode = playlistMap.get(parent)
        requireInvariant(!!parentNode?.isFolder, 'playlist references missing parent folder')
        requireInvariant(!visited.has(parent), 'cycle in playlist hierarchy')
        visited.add(parent)
        parent = parentNode!.parentId
      }
    }
    const positions = new Set<string>()
    const entries = db.rows(ENTRIES).map((row) => {
      const entry = {
        playlistId: db.u32(row, 8),
        trackId: db.u32(row, 4),
        entryIndex: db.u32(row, 0)
      }
      requireInvariant(trackIds.has(entry.trackId), 'playlist entry references missing track')
      requireInvariant(
        playlistMap.has(entry.playlistId) && !playlistMap.get(entry.playlistId)!.isFolder,
        'playlist entry references missing playlist or folder'
      )
      requireInvariant(entry.entryIndex > 0, 'zero playlist entry position')
      const key = `${entry.playlistId}:${entry.entryIndex}`
      requireInvariant(!positions.has(key), 'duplicate playlist entry position')
      positions.add(key)
      return entry
    })
    // Histories do not retain deleted audio, but their live references must be
    // accounted for so a deletion never leaves dangling rows behind.
    const historyIds = new Set(db.rows(11).map((row) => db.u32(row, 0)))
    for (const row of db.rows(HISTORY_ENTRIES)) {
      requireInvariant(trackIds.has(db.u32(row, 0)), 'history entry references missing track')
      requireInvariant(historyIds.has(db.u32(row, 4)), 'history entry references missing history')
    }
    const bankTracks = readUsbPdbBanks(db, trackIds).members.map((member) => member.trackId)
    return {
      tracks,
      playlists,
      entries,
      ...(bankTracks.length ? { protectedTrackIds: [...new Set(bankTracks)] } : {})
    }
  }

  /** Each apply is atomic in memory; failed validation preserves the original bytes. */
  apply(mutation: UsbLibraryMutation): void {
    const candidate = new UsbPdbContainer(this.db.toBuffer())
    const expectedCommentRows = new Map<
      number,
      { head4To94: Buffer; strings: string[]; expectedComment: string }
    >()
    const expectedAttributeRows = new Map<
      number,
      {
        head4To94: Buffer
        strings: string[]
        expectedRating: number
        expectedColorId: number
        expectedInfoCount: string
      }
    >()
    this.applyTo(candidate, mutation, expectedCommentRows, expectedAttributeRows)
    candidate.refresh()
    this.readSnapshot(candidate)
    const verifiedDb = new UsbPdbContainer(candidate.toBuffer())
    for (const { trackId, bpm100 } of mutation.gridUpdates) {
      if (bpm100 === undefined) continue
      const row = verifiedDb.rows(TRACKS).find((item) => verifiedDb.u32(item, 0x48) === trackId)
      if (!row || verifiedDb.u32(row, 0x38) !== bpm100) throw new Error('PDB 网格 BPM 读回不一致')
    }
    if (mutation.keyUpdates.length) {
      const keysById = new Map(
        (verifiedDb.hasTable(KEYS) ? verifiedDb.rows(KEYS) : []).map((row) => [
          verifiedDb.u32(row, 0),
          verifiedDb.string(row, 8)
        ])
      )
      for (const update of mutation.keyUpdates) {
        const row = verifiedDb
          .rows(TRACKS)
          .find((item) => verifiedDb.u32(item, 0x48) === update.trackId)
        const writtenId = row ? verifiedDb.u32(row, 0x20) : 0
        if (!row || !writtenId || (update.keyId !== undefined && writtenId !== update.keyId))
          throw new Error('PDB 曲目调性读回不一致')
        if (update.keyName !== undefined && keysById.get(writtenId) !== update.keyName)
          throw new Error('PDB 调性字典读回不一致')
      }
    }
    for (const [trackId, snapshot] of expectedCommentRows) {
      if (mutation.deleteTrackIds.includes(trackId)) continue
      const row = verifiedDb.rows(TRACKS).find((item) => verifiedDb.u32(item, 0x48) === trackId)
      if (!row) throw new Error('PDB 曲目备注读回失败：曲目记录缺失')
      if (!verifiedDb.rowBytes(row, 4, 90).equals(snapshot.head4To94)) {
        throw new Error('PDB 曲目头部字段校验不一致，已取消写入以保护 U 盘')
      }
      for (let i = 0; i < PDB_TRACK_STRING_SLOT_COUNT; i++) {
        const actual = verifiedDb.string(row, verifiedDb.u16(row, 94 + i * 2))
        const expected = i === TRACK_COMMENT_SLOT ? snapshot.expectedComment : snapshot.strings[i]
        if (actual !== expected) {
          throw new Error('PDB 曲目字符串槽位读回不一致，已取消写入以保护 U 盘')
        }
      }
      if (snapshot.expectedComment.length > DJ_USB_MAX_COMMENT_LENGTH) {
        throw new Error('PDB 曲目备注超出设备安全长度上限')
      }
    }
    for (const [trackId, snapshot] of expectedAttributeRows) {
      if (mutation.deleteTrackIds.includes(trackId)) continue
      const row = verifiedDb.rows(TRACKS).find((item) => verifiedDb.u32(item, 0x48) === trackId)
      if (!row) throw new Error('PDB 曲目评分或颜色读回失败：曲目记录缺失')
      if (!verifiedDb.rowBytes(row, 4, 90).equals(snapshot.head4To94)) {
        throw new Error('PDB 曲目头部字段校验不一致，已取消写入以保护 U 盘')
      }
      if (
        verifiedDb.u8(row, 88) !== snapshot.expectedColorId ||
        verifiedDb.u8(row, 89) !== snapshot.expectedRating
      ) {
        throw new Error('PDB 曲目评分或颜色读回不一致')
      }
      for (let i = 0; i < PDB_TRACK_STRING_SLOT_COUNT; i++) {
        const actual = verifiedDb.string(row, verifiedDb.u16(row, 94 + i * 2))
        const expected =
          i === TRACK_INFO_UPDATE_COUNT_SLOT ? snapshot.expectedInfoCount : snapshot.strings[i]
        if (actual !== expected) {
          throw new Error('PDB 曲目字符串槽位读回不一致，已取消写入以保护 U 盘')
        }
      }
    }
    this.db = verifiedDb
  }

  private applyTo(
    db: UsbPdbContainer,
    mutation: UsbLibraryMutation,
    expectedCommentRows: Map<
      number,
      { head4To94: Buffer; strings: string[]; expectedComment: string }
    >,
    expectedAttributeRows: Map<
      number,
      {
        head4To94: Buffer
        strings: string[]
        expectedRating: number
        expectedColorId: number
        expectedInfoCount: string
      }
    >
  ): void {
    const fields = new Map<number, Record<number, number>>()
    for (const update of mutation.gridUpdates) {
      if (update.bpm100 === undefined) continue
      const row = db.rows(TRACKS).find((item) => db.u32(item, 0x48) === update.trackId)
      if (!row || !Number.isInteger(update.bpm100) || update.bpm100 < 1 || update.bpm100 > 65535)
        throw new Error('无效的网格 BPM')
      fields.set(update.trackId, { 0x38: update.bpm100 })
    }
    if (mutation.keyUpdates.length) {
      requireInvariant(db.hasTable(KEYS), `required table ${KEYS} missing`)
      const currentKeys: UsbKeyTableRow[] = db
        .rows(KEYS)
        .map((row) => ({ id: db.u32(row, 0), name: db.string(row, 8) }))
      for (const update of mutation.keyUpdates) {
        const row = db.rows(TRACKS).find((item) => db.u32(item, 0x48) === update.trackId)
        if (!row) throw new Error('PDB 中未找到目标曲目')
        const assigned =
          update.keyId !== undefined && update.keyName
            ? { keyId: update.keyId, keyName: update.keyName }
            : resolvePioneerUsbKeyAssignment(update.key, currentKeys)
        if (!Number.isInteger(assigned.keyId) || assigned.keyId <= 0 || assigned.keyId > 0xffffffff)
          throw new Error('无效的调性 ID')
        const existing = currentKeys.find((item) => item.id === assigned.keyId)
        if (existing && existing.name !== assigned.keyName) {
          throw new Error('PDB 调性 ID 与现有名称冲突')
        }
        if (!existing) {
          const text = deviceText(assigned.keyName)
          const record = Buffer.alloc(8 + Math.ceil(text.length / 4) * 4)
          record.writeUInt32LE(assigned.keyId, 0)
          record.writeUInt32LE(assigned.keyId, 4)
          text.copy(record, 8)
          db.appendRow(KEYS, record)
          currentKeys.push({ id: assigned.keyId, name: assigned.keyName })
        }
        fields.set(update.trackId, { ...fields.get(update.trackId), 0x20: assigned.keyId })
      }
    }
    if (fields.size) {
      for (const row of db.rows(TRACKS)) {
        const changes = fields.get(db.u32(row, 0x48))
        if (changes) db.replaceRecord(row, changes, true)
      }
      db.refresh()
    }
    for (const update of mutation.commentUpdates) {
      const row = db.rows(TRACKS).find((item) => db.u32(item, 0x48) === update.trackId)
      if (!row) throw new Error('PDB 中未找到目标曲目')
      const strings = Array.from({ length: PDB_TRACK_STRING_SLOT_COUNT }, (_, idx) =>
        db.string(row, db.u16(row, 94 + idx * 2))
      )
      const currentComment = strings[TRACK_COMMENT_SLOT]
      const nextComment = upsertFrkbEnergyCommentTag(currentComment, update.commentTag)
      expectedCommentRows.set(update.trackId, {
        head4To94: Buffer.from(db.rowBytes(row, 4, 90)),
        strings,
        expectedComment: nextComment
      })
      if (nextComment !== currentComment) {
        const rebuilt = rebuildPdbTrackRowWithStringSlot(db, row, TRACK_COMMENT_SLOT, nextComment)
        db.deleteRow(row)
        db.appendRow(TRACKS, rebuilt, true)
      }
    }
    if (mutation.commentUpdates.length) db.refresh()
    if (mutation.attributeUpdates.length) {
      const definedColors = new Set<number>()
      if (db.hasTable(COLORS)) {
        for (const colorRow of db.rows(COLORS)) {
          const c1 = db.u8(colorRow, 4)
          const c2 = db.u8(colorRow, 5)
          if (c1 >= 1 && c1 <= 8) definedColors.add(c1)
          if (c2 >= 1 && c2 <= 8) definedColors.add(c2)
        }
      }
      for (const update of mutation.attributeUpdates) {
        if (update.rating !== undefined && !isValidTrackRating(update.rating)) {
          throw new Error('评分超出有效范围（0-5）')
        }
        if (update.colorId !== undefined && !isValidTrackColorId(update.colorId)) {
          throw new Error('颜色标签编号超出有效范围（0-8）')
        }
        const row = db.rows(TRACKS).find((item) => db.u32(item, 0x48) === update.trackId)
        if (!row) throw new Error('PDB 中未找到目标曲目')
        const oldColorId = db.u8(row, 88)
        const oldRating = db.u8(row, 89)
        const nextColorId = update.colorId !== undefined ? update.colorId : oldColorId
        const nextRating = update.rating !== undefined ? update.rating : oldRating
        if (nextColorId > 0 && definedColors.size > 0 && !definedColors.has(nextColorId)) {
          throw new Error('曲库缺少对应的颜色标签定义')
        }
        const strings = Array.from({ length: PDB_TRACK_STRING_SLOT_COUNT }, (_, idx) =>
          db.string(row, db.u16(row, 94 + idx * 2))
        )
        if (nextColorId === oldColorId && nextRating === oldRating) {
          expectedAttributeRows.set(update.trackId, {
            head4To94: Buffer.from(db.rowBytes(row, 4, 90)),
            strings,
            expectedRating: oldRating,
            expectedColorId: oldColorId,
            expectedInfoCount: strings[TRACK_INFO_UPDATE_COUNT_SLOT]
          })
          continue
        }
        const rawCount = strings[TRACK_INFO_UPDATE_COUNT_SLOT]
        if (!/^\d*$/.test(rawCount)) {
          throw new Error('PDB 曲目更新计数无效')
        }
        const oldCount = rawCount ? Number(rawCount) : 0
        if (!Number.isSafeInteger(oldCount) || oldCount < 0 || oldCount >= 0x7fffffff) {
          throw new Error('PDB 曲目更新计数超出安全范围')
        }
        const nextInfoCount = String(oldCount + 1)
        const expectedHead = Buffer.from(db.rowBytes(row, 4, 90))
        expectedHead[84] = nextColorId
        expectedHead[85] = nextRating
        expectedAttributeRows.set(update.trackId, {
          head4To94: expectedHead,
          strings,
          expectedRating: nextRating,
          expectedColorId: nextColorId,
          expectedInfoCount: nextInfoCount
        })
        const comment = expectedCommentRows.get(update.trackId)
        if (comment) {
          comment.head4To94 = expectedHead
          comment.strings[TRACK_INFO_UPDATE_COUNT_SLOT] = nextInfoCount
        }
        const rebuilt = rebuildPdbTrackRowWithOverrides(db, row, {
          headMutator: (head) => {
            head[88] = nextColorId
            head[89] = nextRating
          },
          stringSlots: new Map([[TRACK_INFO_UPDATE_COUNT_SLOT, nextInfoCount]])
        })
        db.deleteRow(row)
        db.appendRow(TRACKS, rebuilt, true)
      }
    }
    if (mutation.attributeUpdates.length) db.refresh()
    const before = this.readSnapshot(db)
    const tracks = new Set(before.tracks.map((track) => track.id))
    const playlists = new Map(before.playlists.map((playlist) => [playlist.id, playlist]))
    const deletedTracks = uniqueIds(mutation.deleteTrackIds, 'deleted tracks')
    const deletedPlaylists = uniqueIds(mutation.deletePlaylistIds, 'deleted playlists')
    for (const id of deletedTracks) requireInvariant(tracks.has(id), `track ${id} missing`)
    for (const id of deletedPlaylists) requireInvariant(playlists.has(id), `playlist ${id} missing`)
    for (const playlist of before.playlists) {
      requireInvariant(
        !deletedPlaylists.has(playlist.parentId) || deletedPlaylists.has(playlist.id),
        'playlist deletion omits a descendant'
      )
    }
    if (deletedTracks.size) this.validateTrackDeletionTables(db)
    const requirePlaylist = (id: number): void => {
      requireInvariant(
        !!playlists.get(id) && !playlists.get(id)!.isFolder && !deletedPlaylists.has(id),
        `playlist ${id} missing, a folder, or scheduled for deletion`
      )
    }
    const removed = new Map<number, Set<number>>()
    for (const removal of mutation.removals) {
      requirePlaylist(removal.playlistId)
      const existing = removed.get(removal.playlistId) ?? new Set<number>()
      const rows = orderedUsbEntries(before.entries, removal.playlistId)
      for (const row of resolveUsbRemoval(rows, removal)) existing.add(row.entryIndex)
      removed.set(removal.playlistId, existing)
    }
    if (deletedPlaylists.size) {
      const parents = new Set([...deletedPlaylists].map((id) => playlists.get(id)!.parentId))
      const entries = db.rows(ENTRIES).filter((row) => deletedPlaylists.has(db.u32(row, 8)))
      for (const row of db.rows(PLAYLISTS))
        if (deletedPlaylists.has(db.u32(row, 12))) db.deleteRow(row)
      if (entries.length) {
        db.finishTransaction()
        for (const row of entries) db.deleteRow(row)
        db.finishTransaction()
      } else db.refresh()
      for (const parent of parents) {
        const siblings = db
          .rows(PLAYLISTS)
          .filter((row) => db.u32(row, 0) === parent)
          .sort((a, b) => db.u32(a, 8) - db.u32(b, 8) || db.u32(a, 12) - db.u32(b, 12))
        siblings.forEach((row, position) => db.replaceRecord(row, { 8: position }))
      }
      db.finishTransaction()
    }
    const compactPlaylists = new Set(removed.keys())
    if (deletedTracks.size) {
      pruneUsbPdbBankTracks(db, tracks, deletedTracks)
      this.pruneDeletedTrackArtwork(db, deletedTracks)
      const byId = new Map(db.rows(TRACKS).map((row) => [db.u32(row, 0x48), row]))
      const groupRows = (type: number, at: number) => {
        const groups = new Map<number, UsbPdbRow[]>()
        for (const row of db.rows(type)) {
          const id = db.u32(row, at)
          if (!deletedTracks.has(id)) continue
          const rows = groups.get(id) ?? []
          rows.push(row)
          groups.set(id, rows)
        }
        return groups
      }
      const history = groupRows(HISTORY_ENTRIES, 0)
      const membership = groupRows(ENTRIES, 4)
      let remaining = tracks.size
      // A content deletion, its membership removals and each affected list's
      // renumbering have distinct page histories, even for a batch selection.
      for (const id of deletedTracks) {
        db.deleteRow(byId.get(id)!)
        for (const row of history.get(id) ?? []) db.deleteRow(row)
        remaining--
        for (const row of db.rows(19)) {
          readUsbPdbExportMetadata(db, row)
          db.replaceRecord(row, { 4: remaining }, true)
        }
        db.finishTransaction()
        for (const row of membership.get(id) ?? []) {
          compactPlaylists.add(db.u32(row, 8))
          db.deleteRow(row)
        }
        db.finishTransaction()
      }
    }
    // Leave unrelated playlists (including existing gaps) byte-for-byte intact.
    for (const playlistId of compactPlaylists) {
      const rows = db
        .rows(ENTRIES)
        .filter((row) => db.u32(row, 8) === playlistId)
        .sort((a, b) => db.u32(a, 0) - db.u32(b, 0))
      let position = 0
      for (const row of rows) {
        if (removed.get(playlistId)?.has(db.u32(row, 0))) db.deleteRow(row)
        else db.replaceRecord(row, { 0: ++position })
      }
      db.finishTransaction()
    }
    const members = new Map<number, Set<number>>()
    const nextPositions = new Map<number, number>()
    for (const row of db.rows(ENTRIES)) {
      const playlistId = db.u32(row, 8)
      const set = members.get(playlistId) ?? new Set<number>()
      set.add(db.u32(row, 4))
      members.set(playlistId, set)
      nextPositions.set(playlistId, Math.max(nextPositions.get(playlistId) ?? 0, db.u32(row, 0)))
    }
    for (const addition of mutation.additions) {
      requirePlaylist(addition.playlistId)
      uniqueIds(addition.trackIds, 'added tracks')
      const set = members.get(addition.playlistId) ?? new Set<number>()
      for (const id of addition.trackIds) {
        requireInvariant(tracks.has(id) && !deletedTracks.has(id), `track ${id} missing or deleted`)
        if (set.has(id)) continue
        const next = (nextPositions.get(addition.playlistId) ?? 0) + 1
        requireInvariant(next <= 0xffffffff, 'playlist entry positions exhausted')
        const content = Buffer.alloc(12)
        content.writeUInt32LE(next, 0)
        content.writeUInt32LE(id, 4)
        content.writeUInt32LE(addition.playlistId, 8)
        db.appendRow(ENTRIES, content)
        set.add(id)
        nextPositions.set(addition.playlistId, next)
      }
      members.set(addition.playlistId, set)
    }
    db.refresh()
    const reordered = new Set<number>()
    for (const reorder of mutation.reorders) {
      requirePlaylist(reorder.playlistId)
      requireInvariant(!reordered.has(reorder.playlistId), 'duplicate playlist reorder')
      reordered.add(reorder.playlistId)
      const rows = db
        .rows(ENTRIES)
        .filter((row) => db.u32(row, 8) === reorder.playlistId)
        .sort((a, b) => db.u32(a, 0) - db.u32(b, 0))
      usbMemberPermutation(
        rows.map((row) => db.u32(row, 4)),
        reorder.trackIds,
        'reorder must specify the entire final playlist membership'
      )
      rows.forEach((row, index) =>
        db.replaceRecord(row, { 0: index + 1, 4: reorder.trackIds[index] })
      )
    }
  }

  private validateTrackDeletionTables(db: UsbPdbContainer): void {
    // Known name/settings/history-sync tables do not describe track membership.
    // Unknown schemas might; never infer their fields from integer coincidences.
    const understood = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 15, 16, 19])
    for (const type of db.tableTypes()) {
      requireInvariant(
        understood.has(type) || db.rows(type).length === 0 || isKnownUsbPdbSettingsTable(db, type),
        `track deletion blocked by populated unknown table ${type}`
      )
    }
  }

  private pruneDeletedTrackArtwork(db: UsbPdbContainer, deletedTracks: Set<number>): void {
    // Deep Symmetry's track layout (+0x1c) is the only artwork ID reference
    // in the understood legacy schemas. Albums contain artist/name fields;
    // playlist rows contain parent/order/name fields, neither has artwork.
    // https://djl-analysis.deepsymmetry.org/rekordbox-export-analysis/exports.html
    const rows = db.rows(ARTWORK)
    const pathsById = new Map(rows.map((row) => [db.u32(row, 0), db.string(row, 4)]))
    const affectedPaths = new Set<string>()
    const retainedIds = new Set<number>()
    const pathKey = (value: string) => value.replace(/\\/g, '/').toLowerCase()
    for (const row of db.rows(TRACKS)) {
      const artworkId = db.u32(row, 0x1c)
      if (!artworkId) continue
      if (deletedTracks.has(db.u32(row, 0x48))) {
        const artworkPath = pathsById.get(artworkId)
        if (artworkPath) affectedPaths.add(pathKey(artworkPath))
      } else retainedIds.add(artworkId)
    }
    for (const row of rows) {
      if (!retainedIds.has(db.u32(row, 0)) && affectedPaths.has(pathKey(db.string(row, 4)))) {
        db.deleteRow(row)
      }
    }
  }

  toBuffer(): Buffer {
    return this.db.toBuffer()
  }
}

/** Tag associations are ext type 4, as documented by Deep Symmetry's Kaitai schema. */
export const pruneUsbPdbExtTracks = (
  bytes: Buffer,
  deletedIds: number[],
  originalIds?: number[]
): Buffer => {
  const deleted = uniqueIds(deletedIds, 'deleted tracks')
  if (!deleted.size) return Buffer.from(bytes)
  const db = new UsbPdbContainer(bytes)
  for (const type of db.tableTypes()) {
    const rows = db.rows(type)
    if (type === 3 || type === 4 || !rows.length) continue
    if (type === 6 && originalIds) {
      for (const row of checkExtensionTracks(db, originalIds))
        if (deleted.has(db.u32(row, 24))) db.deleteRow(row)
      continue
    }
    // The only observed standalone ext type 7 row has no track associations.
    // Accept its documented shape, but reject different layouts and all other
    // populated unknown tables, whose references cannot safely be rewritten.
    requireInvariant(
      type === 7 && rows.every((row) => isStandaloneExtSettings(db, row)),
      `track deletion blocked by populated unknown exportExt table ${type}`
    )
  }
  for (const row of db.rows(4)) {
    db.requireRowBytes(row, 0, 16)
    requireInvariant(
      db.u32(row, 0) === 0 && db.u32(row, 12) === 3,
      'unsupported exportExt tag association layout'
    )
    if (deleted.has(db.u32(row, 4))) db.deleteRow(row)
  }
  return db.toBuffer()
}

const isStandaloneExtSettings = (db: UsbPdbContainer, row: UsbPdbRow): boolean => {
  db.requireRowBytes(row, 0, 34)
  if (db.u16(row, 0) !== 0x700) return false
  for (let offset = 4; offset < 24; offset += 4) {
    if (db.u32(row, offset) !== 0) return false
  }
  if (db.u8(row, 28) !== 3) return false
  for (let offset = 29; offset < 34; offset++) {
    const stringOffset = db.u8(row, offset)
    if (db.string(row, stringOffset) !== '') return false
  }
  return true
}
