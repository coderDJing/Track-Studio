import { deflateSync, inflateSync } from 'node:zlib'
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite'
import type {
  IPioneerPlaylistTrack,
  IRekordboxBeatGridEntry,
  ISongHotCue,
  ISongMemoryCue
} from '../../../types/globals'
import { isEngineMemoryCueAddress } from '../../../shared/memoryCues'
import { upsertFrkbEnergyCommentTag } from '../../../shared/djFrkbAnalysis'
import { normalizeCamelotKey } from '../../../shared/keyDisplay'
import type { PioneerUsbWriteOperation } from '../../../shared/pioneerUsbWrite'
import type { PioneerUsbSongEdit } from '../../../shared/pioneerUsbEditing'
import {
  createSongBeatGridMapV2FromRekordboxEntries,
  normalizeSongBeatGridMapV2
} from '../../../shared/songBeatGridMapV2'

export const ENGINE_KEYS = [
  'C',
  'Am',
  'G',
  'Em',
  'D',
  'Bm',
  'A',
  'F#m',
  'E',
  'C#m',
  'B',
  'G#m',
  'F#',
  'Ebm',
  'Db',
  'Bbm',
  'Ab',
  'Fm',
  'Eb',
  'Cm',
  'Bb',
  'Gm',
  'F',
  'Dm'
] as const

export function resolveEngineKeyIndex(keyText: string): number {
  const target = normalizeCamelotKey(keyText)
  if (!target) throw new Error('不支持写入该调性')
  const index = ENGINE_KEYS.findIndex((candidate) => normalizeCamelotKey(candidate) === target)
  if (index < 0) throw new Error('不支持写入该调性')
  return index
}

function encodeEngineBeatGridBank(value: unknown, rate: number, samples: number) {
  const map = normalizeSongBeatGridMapV2(value, { allowSingleClip: true })
  if (!map?.clips.length || !(rate > 0 && samples > 0 && Number.isFinite(samples)))
    throw new Error('无法写入 Engine DJ 拍网')
  const markers: { sample: number; beat: number }[] = []
  for (const [i, clip] of map.clips.entries()) {
    const step = (60 * rate) / clip.bpm
    const offset = Math.ceil(((clip.startSec - clip.anchorSec) * rate) / step - 1e-6)
    const sample = clip.anchorSec * rate + offset * step
    const phase = offset - clip.downbeatBeatOffset
    const previous = markers.at(-1)
    let beat = phase
    if (previous) {
      const previousStep = (60 * rate) / map.clips[i - 1].bpm
      beat = previous.beat + Math.round((sample - previous.sample) / previousStep)
      if (
        beat <= previous.beat ||
        (beat - phase) % 4 !== 0 ||
        Math.abs(previous.sample + (beat - previous.beat) * previousStep - sample) >
          Math.max(2, rate * 0.001)
      )
        throw new Error('此分段拍网含有 Engine DJ 无法表示的节拍跳变')
    }
    markers.push({ sample, beat })
    if (i === map.clips.length - 1) {
      const count = Math.max(1, Math.ceil((samples - sample) / step))
      markers.push({ sample: sample + count * step, beat: beat + count })
    }
  }
  const bankBuf = Buffer.alloc(8 + 24 * markers.length)
  bankBuf.writeBigUInt64BE(BigInt(markers.length))
  markers.forEach((marker, index) => {
    const pos = 8 + 24 * index
    bankBuf.writeDoubleLE(marker.sample, pos)
    bankBuf.writeBigInt64LE(BigInt(marker.beat), pos + 8)
    bankBuf.writeInt32LE(markers[index + 1] ? markers[index + 1].beat - marker.beat : 0, pos + 16)
    bankBuf.writeInt32LE(index === markers.length - 1 ? 1 : 0, pos + 20)
  })
  return { bank: bankBuf, initialBpm: map.clips[0].bpm }
}

const sameMs = (a: number, b: number) => Math.round(a * 1000) === Math.round(b * 1000)

export function unpack(value: SQLOutputValue | undefined) {
  if (!(value instanceof Uint8Array) || value.length < 5) throw new Error('Engine DJ 分析数据缺失')
  const data = Buffer.from(value)
  const bytes = inflateSync(data.subarray(4), { maxOutputLength: 16 * 1024 * 1024 })
  if (data.readUInt32BE() !== bytes.length) throw new Error('Engine DJ 分析数据长度异常')
  return bytes
}

function pack(bytes: Buffer) {
  const header = Buffer.alloc(4)
  header.writeUInt32BE(bytes.length)
  return Buffer.concat([header, deflateSync(bytes)])
}

function bank(bytes: Buffer, loop: boolean) {
  const n = Number(loop ? bytes.readBigInt64LE() : bytes.readBigInt64BE())
  if (n !== 8) throw new Error('无法识别 Engine DJ 槽位格式')
  const slots: Buffer[] = []
  let pos = 8
  for (let i = 0; i < n; i++) {
    const end = pos + 1 + bytes.readUInt8(pos) + (loop ? 22 : 12)
    if (end > bytes.length) throw new Error('Engine DJ 槽位数据不完整')
    slots.push(bytes.subarray(pos, end))
    pos = end
  }
  if (!loop && bytes.length - pos < 17) throw new Error('Main Cue 数据不完整')
  return { slots, prefix: bytes.subarray(0, 8), suffix: bytes.subarray(pos) }
}

function grid(bytes: Buffer) {
  const rate = bytes.readDoubleBE()
  const samples = bytes.readDoubleBE(8)
  let pos = 17
  const banks = Array.from({ length: 2 }, () => {
    const count = Number(bytes.readBigInt64BE(pos))
    pos += 8
    if (!Number.isSafeInteger(count) || count < 0 || count > (bytes.length - pos) / 24)
      throw new Error('Engine DJ 网格长度异常')
    const markers = Array.from({ length: count }, () => {
      const offset = pos
      pos += 24
      return {
        sample: bytes.readDoubleLE(offset),
        beat: Number(bytes.readBigInt64LE(offset + 8)),
        offset
      }
    })
    return markers
  })
  if (!(rate > 0 && rate <= 768000 && samples > 0 && Number.isFinite(samples)))
    throw new Error('无效采样率或时长')
  const markers = banks[1].length ? banks[1] : banks[0]
  const entries: IRekordboxBeatGridEntry[] = []
  for (let i = 1; i < markers.length; i++) {
    const a = markers[i - 1],
      b = markers[i]
    const step = (b.sample - a.sample) / (b.beat - a.beat)
    if (
      !Number.isSafeInteger(a.beat) ||
      !Number.isSafeInteger(b.beat) ||
      !Number.isFinite(step) ||
      step <= 0 ||
      b.beat <= a.beat ||
      b.beat - a.beat > 100000 ||
      entries.length > 100000
    )
      throw new Error('Engine DJ 网格锚点异常')
    const first = Math.max(a.beat, a.beat + Math.ceil(-a.sample / step))
    for (let beat = first; beat < b.beat + (i === markers.length - 1 ? 1 : 0); beat++) {
      const sample = a.sample + (beat - a.beat) * step
      if (sample > samples) break
      entries.push({
        timeMs: (sample / rate) * 1000,
        beatNumber: (((beat % 4) + 4) % 4) + 1,
        bpm: (60 * rate) / step
      })
    }
  }
  return { rate, samples, entries, banks }
}

export function performanceTable(db: DatabaseSync) {
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='PerformanceData'").get())
    return 'PerformanceData'
  if (db.prepare("SELECT 1 FROM pragma_table_info('Track') WHERE name='beatData'").get())
    return 'Track'
  return undefined
}

function performanceRow(db: DatabaseSync, table: 'Track' | 'PerformanceData', id: number) {
  const activeColumn = db
    .prepare('SELECT 1 FROM pragma_table_info(?) WHERE name=?')
    .get(table, 'activeOnLoadLoops')
    ? 'activeOnLoadLoops'
    : 'NULL AS activeOnLoadLoops'
  return db
    .prepare(
      `SELECT beatData,trackData,quickCues,loops,${activeColumn} FROM ${table} WHERE ${table === 'Track' ? 'id' : 'trackId'}=?`
    )
    .get(id)
}

export function readPerformance(
  db: DatabaseSync,
  table: 'Track' | 'PerformanceData',
  trackId: number
): Partial<IPioneerPlaylistTrack> {
  const row = performanceRow(db, table, trackId)
  if (!row) return {}
  const out: Partial<IPioneerPlaylistTrack> = {}
  if (row.beatData) {
    const parsed = grid(unpack(row.beatData))
    out.sampleRate = parsed.rate
    out.rekordboxGridEntries = parsed.entries
    out.beatGridMap = createSongBeatGridMapV2FromRekordboxEntries(parsed.entries) ?? undefined
  }
  const rate = out.sampleRate || (row.trackData && unpack(row.trackData).readDoubleBE())
  if (typeof rate !== 'number' || rate <= 0) return out
  const hotCues: ISongHotCue[] = [],
    memoryCues: ISongMemoryCue[] = []
  if (row.quickCues) {
    const quick = bank(unpack(row.quickCues), false)
    const main = quick.suffix.readDoubleBE(0)
    if (quick.suffix[8] && main >= 0)
      memoryCues.push({
        engineCue: { kind: 'main' },
        sec: main / rate,
        comment: 'Main Cue',
        source: 'engine'
      })
    quick.slots.forEach((slot, index) => {
      const off = 1 + slot[0],
        sec = slot.readDoubleBE(off) / rate
      if (sec >= 0)
        hotCues.push({
          slot: index,
          sec,
          comment: slot.toString('utf8', 1, off),
          color: '#' + slot.subarray(off + 9).toString('hex'),
          source: 'engine'
        })
    })
  }
  if (row.loops instanceof Uint8Array)
    bank(Buffer.from(row.loops), true).slots.forEach((slot, index) => {
      const off = 1 + slot[0],
        sec = slot.readDoubleLE(off) / rate,
        loopEndSec = slot.readDoubleLE(off + 8) / rate
      if (slot[off + 16] && slot[off + 17] && sec >= 0 && loopEndSec > sec)
        memoryCues.push({
          sec,
          loopEndSec,
          engineCue: { kind: 'saved-loop', slot: index },
          isLoop: true,
          activeLoop: (Number(row.activeOnLoadLoops) & (1 << index)) !== 0,
          comment: slot.toString('utf8', 1, off),
          color: '#' + slot.subarray(off + 19).toString('hex'),
          source: 'engine'
        })
    })
  return { ...out, hotCues, memoryCues }
}

// Change only the addressed slot or the adjusted grid. Main Cue, unused banks,
// partially set loops and firmware extension bytes survive a round trip.
export function editPerformance(db: DatabaseSync, id: number, edit: PioneerUsbSongEdit) {
  const table = performanceTable(db)
  if (edit.kind === 'set-energy-comment') {
    const trackRow = db.prepare('SELECT comment FROM Track WHERE id=?').get(id)
    if (!trackRow) throw new Error('找不到目标曲目')
    const nextComment = upsertFrkbEnergyCommentTag(
      typeof trackRow.comment === 'string' ? trackRow.comment : '',
      edit.commentTag
    )
    db.prepare('UPDATE Track SET comment=?, isPerfomanceDataOfPackedTrackChanged=1 WHERE id=?').run(
      nextComment,
      id
    )
    const verifyRow = db.prepare('SELECT comment FROM Track WHERE id=?').get(id)
    if (!verifyRow || verifyRow.comment !== nextComment) {
      throw new Error('Engine DJ 曲目备注读回不一致')
    }
    return table ? readPerformance(db, table, id) : {}
  }
  if (!table) throw new Error('此曲库没有 Engine DJ 分析数据')
  const row = performanceRow(db, table, id)
  if (!row) throw new Error('找不到曲目分析')
  const idColumn = table === 'Track' ? 'id' : 'trackId'
  if (edit.kind === 'shift-grid') {
    if (db.prepare('SELECT isBeatGridLocked AS locked FROM Track WHERE id=?').get(id)?.locked)
      throw new Error('此曲目的拍网已锁定')
    let bytes = unpack(row.beatData)
    let parsed = grid(bytes)
    if (!parsed.entries.length) throw new Error('此曲目没有可平移的拍网')
    if (!parsed.banks[1].length) {
      // Initialize the editable grid from the factory grid, retaining any trailing extension.
      const end = 25 + 24 * parsed.banks[0].length
      bytes = Buffer.concat([
        bytes.subarray(0, end),
        bytes.subarray(17, end),
        bytes.subarray(end + 8)
      ])
      parsed = grid(bytes)
    }
    bytes[16] = 1
    for (const marker of parsed.banks[1])
      bytes.writeDoubleLE(marker.sample + (edit.offsetMs * parsed.rate) / 1000, marker.offset)
    db.prepare(`UPDATE ${table} SET beatData=? WHERE ${idColumn}=?`).run(pack(bytes), id)
  } else if (edit.kind === 'replace-grid') {
    if (db.prepare('SELECT isBeatGridLocked AS locked FROM Track WHERE id=?').get(id)?.locked)
      throw new Error('此曲目的拍网已锁定')
    const bytes = unpack(row.beatData)
    const parsed = grid(bytes)
    const bank0End = 25 + 24 * parsed.banks[0].length
    const bank1End = bank0End + 8 + 24 * parsed.banks[1].length
    const { bank: bank1, initialBpm } = encodeEngineBeatGridBank(
      edit.beatGridMap,
      parsed.rate,
      parsed.samples
    )
    const header = Buffer.from(bytes.subarray(0, 17))
    header[16] = 1
    const nextBeatData = Buffer.concat([
      header,
      bytes.subarray(17, bank0End),
      bank1,
      bytes.subarray(bank1End)
    ])
    grid(nextBeatData)
    db.prepare(`UPDATE ${table} SET beatData=? WHERE ${idColumn}=?`).run(pack(nextBeatData), id)
    db.prepare('UPDATE Track SET bpmAnalyzed=?, bpm=? WHERE id=?').run(
      initialBpm,
      Math.round(initialBpm),
      id
    )
  } else if (edit.kind === 'set-key') {
    const keyIndex = resolveEngineKeyIndex(edit.key)
    db.prepare('UPDATE Track SET key=? WHERE id=?').run(keyIndex, id)
    if (row.trackData instanceof Uint8Array && row.trackData.length >= 5) {
      const trackBytes = unpack(row.trackData)
      if (trackBytes.length >= 20) {
        trackBytes.writeInt32BE(keyIndex, 16)
        db.prepare(`UPDATE ${table} SET trackData=? WHERE ${idColumn}=?`).run(pack(trackBytes), id)
      }
    }
  } else {
    const trackData = unpack(row.trackData)
    const rate = trackData.readDoubleBE()
    if (!(rate > 0 && Number.isFinite(rate))) throw new Error('无效采样率')
    const samples = Number(trackData.readBigInt64BE(8))
    if (
      'cue' in edit &&
      (!Number.isFinite(edit.cue.sec) ||
        edit.cue.sec < 0 ||
        (edit.cue.loopEndSec ?? edit.cue.sec) * rate > samples)
    )
      throw new Error('标点超出曲目时长')
    const quick = bank(unpack(row.quickCues), false)
    const mainTime = quick.suffix[8] ? quick.suffix.readDoubleBE(0) / rate : -1
    const memoryWrite = edit.kind === 'add-memory-cue'
    const memoryDelete = edit.kind === 'delete-memory-cue'
    const address = memoryWrite ? edit.cue.engineCue : memoryDelete ? edit.engineCue : undefined
    if (address !== undefined && !isEngineMemoryCueAddress(address))
      throw new Error('无效的 Engine DJ 标点槽位')
    const isMain = memoryWrite && edit.cue.loopEndSec === undefined && !edit.cue.isLoop
    if (memoryWrite && edit.newLoop && (address || isMain)) throw new Error('新循环必须使用空槽位')
    if (memoryWrite && address && (address.kind === 'main') !== isMain)
      throw new Error('Engine DJ 标点类型与循环范围不符')
    const deletingMain =
      memoryDelete &&
      (address ? address.kind === 'main' : mainTime >= 0 && sameMs(mainTime, edit.sec))
    if (deletingMain && (mainTime < 0 || !sameMs(mainTime, edit.sec)))
      throw new Error('Main Cue 已变化，请刷新')
    if (
      deletingMain &&
      !address &&
      row.loops instanceof Uint8Array &&
      bank(Buffer.from(row.loops), true).slots.some(
        (s) => s[s[0] + 17] && s[s[0] + 18] && sameMs(s.readDoubleLE(s[0] + 1) / rate, edit.sec)
      )
    )
      throw new Error('同一位置有多个标点，请按槽位选择')
    if (deletingMain || isMain) {
      quick.suffix.writeDoubleBE(
        edit.kind === 'add-memory-cue' ? edit.cue.sec * rate : quick.suffix.readDoubleBE(9),
        0
      )
      quick.suffix[8] = deletingMain ? 0 : 1
      db.prepare(`UPDATE ${table} SET quickCues=? WHERE ${idColumn}=?`).run(
        pack(Buffer.concat([quick.prefix, ...quick.slots, quick.suffix])),
        id
      )
    } else {
      const loop = edit.kind === 'add-memory-cue' || edit.kind === 'delete-memory-cue'
      const column = loop ? 'loops' : 'quickCues'
      const value = row[column]
      if (!(value instanceof Uint8Array)) throw new Error('此曲目没有可编辑的槽位')
      const { slots, prefix, suffix } = loop ? bank(Buffer.from(value), true) : quick
      const cue = 'cue' in edit ? edit.cue : undefined
      if (cue && (loop !== Boolean(cue.isLoop) || loop !== (cue.loopEndSec !== undefined)))
        throw new Error('Engine DJ 使用独立的 Hot Cue 与 Saved Loop 槽位')
      const time = cue?.sec ?? (edit.kind === 'delete-memory-cue' ? edit.sec : 0)
      const matches =
        !loop || (memoryWrite && edit.newLoop)
          ? []
          : slots
              .map((s, i) => ({ s, i }))
              .filter(
                ({ s }) =>
                  s[s[0] + 17] &&
                  s[s[0] + 18] &&
                  sameMs(s.readDoubleLE(1 + s[0]) / rate, time) &&
                  (!cue || sameMs(s.readDoubleLE(9 + s[0]) / rate, cue.loopEndSec!))
              )
      if (!address && loop && matches.length > 1)
        throw new Error('同一位置有多个 Saved Loop，请按槽位选择')
      const index =
        edit.kind === 'set-hot-cue'
          ? edit.cue.slot
          : edit.kind === 'delete-hot-cue'
            ? edit.slot
            : address?.kind === 'saved-loop'
              ? address.slot
              : (matches[0]?.i ??
                (cue ? slots.findIndex((s) => !s[s[0] + 17] && !s[s[0] + 18]) : -1))
      if (!Number.isInteger(index) || index < 0 || index >= 8) throw new Error('未找到可用槽位')
      const previous = slots[index]
      if (
        address?.kind === 'saved-loop' &&
        memoryDelete &&
        !matches.some((match) => match.i === index)
      )
        throw new Error('Saved Loop 已变化，请刷新')
      const label = cue
        ? cue.comment !== undefined
          ? Buffer.from(cue.comment)
          : previous.subarray(1, 1 + previous[0])
        : Buffer.alloc(0)
      if (loop) {
        const active = cue && 'activeLoop' in cue ? cue.activeLoop : undefined
        const before = Number(row.activeOnLoadLoops || 0)
        if (!Number.isInteger(before) || before < 0 || before > 255)
          throw new Error('无法识别 Active Loop 格式')
        const mask = 1 << index
        const after = !cue || active === false ? before & ~mask : active ? before | mask : before
        if (before !== after) {
          const supported = db
            .prepare('SELECT 1 FROM pragma_table_info(?) WHERE name=?')
            .get(table, 'activeOnLoadLoops')
          if (!supported) throw new Error('此版 Engine DJ 不支持 Active Loop')
          db.prepare(`UPDATE ${table} SET activeOnLoadLoops=? WHERE ${idColumn}=?`).run(after, id)
        }
      }
      if (label.length > 255) throw new Error('标点名称过长')
      const body = Buffer.alloc(loop ? 22 : 12)
      if (loop) {
        body.writeDoubleLE(cue ? cue.sec * rate : -1)
        body.writeDoubleLE(cue?.loopEndSec !== undefined ? cue.loopEndSec * rate : -1, 8)
        body[16] = body[17] = cue ? 1 : 0
      } else body.writeDoubleBE(cue ? cue.sec * rate : -1)
      if (cue) {
        const pos = loop ? 18 : 8
        const previousColor = previous.subarray(-4)
        if (cue.color && /^#[0-9a-f]{6}$/i.test(cue.color))
          Buffer.from('ff' + cue.color.slice(1), 'hex').copy(body, pos)
        else if (previousColor[0]) previousColor.copy(body, pos)
        else Buffer.from('ff00aaff', 'hex').copy(body, pos)
      }
      slots[index] = Buffer.concat([Buffer.from([label.length]), label, body])
      const data = Buffer.concat([prefix, ...slots, suffix])
      db.prepare(`UPDATE ${table} SET ${column}=? WHERE ${idColumn}=?`).run(
        loop ? data : pack(data),
        id
      )
    }
  }
  db.prepare('UPDATE Track SET isPerfomanceDataOfPackedTrackChanged=1 WHERE id=?').run(id)
  return readPerformance(db, table, id)
}

export function replacePerformanceCues(
  db: DatabaseSync,
  operation: Extract<PioneerUsbWriteOperation, { kind: 'set-cues' }>
) {
  const table = performanceTable(db)
  if (!table) throw new Error('此曲库没有 Engine DJ 分析数据')
  const { trackId, hotCues, memoryCues } = operation
  const previous = readPerformance(db, table, trackId)
  if (!previous.hotCues || !previous.memoryCues) throw new Error('无法完整读取标点')
  const hotSlots = new Set(hotCues.map((cue) => cue.slot))
  for (const cue of previous.hotCues) {
    if (!hotSlots.has(cue.slot))
      editPerformance(db, trackId, { kind: 'delete-hot-cue', slot: cue.slot })
  }
  for (const cue of hotCues) {
    if (cue.slot === undefined) throw new Error('缺少 Hot Cue 槽位')
    editPerformance(db, trackId, {
      kind: 'set-hot-cue',
      cue: { ...cue, slot: cue.slot, isLoop: cue.loopEndSec !== undefined }
    })
  }
  const occupied = new Set<number>()
  let mainCount = 0
  for (const cue of memoryCues) {
    if (cue.loopEndSec === undefined && ++mainCount > 1)
      throw new Error('Engine DJ 每首歌只有一个 Main Cue')
    if (cue.engineCue === undefined) continue
    if (
      !isEngineMemoryCueAddress(cue.engineCue) ||
      (cue.engineCue.kind === 'main') !== (cue.loopEndSec === undefined)
    )
      throw new Error('无效的 Engine DJ 标点类型')
    if (cue.engineCue.kind === 'saved-loop') {
      if (occupied.has(cue.engineCue.slot)) throw new Error('Saved Loop 槽位重复')
      occupied.add(cue.engineCue.slot)
    }
  }
  // Old bulk callers have no slot metadata. Keep matching native slots before assigning new loops.
  const normalized = memoryCues.map((cue) => ({
    ...cue,
    engineCue:
      cue.engineCue ?? (cue.loopEndSec === undefined ? { kind: 'main' as const } : undefined),
    isLoop: cue.loopEndSec !== undefined
  }))
  // Resolve unchanged ranges first so an edited sibling cannot take their native slot.
  for (const exactRange of [true, false]) {
    for (const cue of normalized) {
      if (cue.engineCue) continue
      const matches = previous.memoryCues.filter(
        (old) =>
          old.engineCue?.kind === 'saved-loop' &&
          !occupied.has(old.engineCue.slot) &&
          sameMs(old.sec, cue.sec) &&
          (!exactRange || sameMs(old.loopEndSec!, cue.loopEndSec!))
      )
      if (matches.length > 1) throw new Error('同一位置有多个 Saved Loop，请指定槽位')
      const address = matches[0]?.engineCue
      if (address?.kind === 'saved-loop') {
        cue.engineCue = address
        occupied.add(address.slot)
      }
    }
  }
  for (const cue of previous.memoryCues) {
    const address = cue.engineCue!
    if (address.kind === 'main' ? mainCount === 0 : !occupied.has(address.slot))
      editPerformance(db, trackId, { kind: 'delete-memory-cue', sec: cue.sec, engineCue: address })
  }
  // Populate explicitly reserved slots first so implicit allocations cannot claim one.
  for (const cue of [
    ...normalized.filter((c) => c.engineCue),
    ...normalized.filter((c) => !c.engineCue)
  ])
    editPerformance(db, trackId, { kind: 'add-memory-cue', cue, newLoop: !cue.engineCue })
}
