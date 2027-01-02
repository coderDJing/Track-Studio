import { readUsbPdbExportMetadata } from './usbPdbSettings'
import { UsbPdbContainer, type UsbPdbRow } from './usbPdbContainer'
import { catalogColumns, validateCatalog, type CatalogRow, type UsbCatalog } from './usbCatalog'

export const trackWords =
  'contentLink samplingRate artist_id_composer fileSize masterContentId masterDbId image_id key_id artist_id_originalArtist label_id artist_id_remixer bitrate trackNo bpmx100 genre_id album_id artist_id_artist content_id'.split(
    ' '
  )
export const trackShorts = 'discNo djPlayCount releaseYear bitDepth length analysedBits'.split(' ')
export const trackText = [
  'isrc',
  '',
  'informationUpdateCount',
  'analysisDataUpdateCount',
  'cueUpdateCount',
  'kuvoDeliveryComment',
  'isKuvoDeliverStatusOn',
  'isHotCueAutoLoadOn',
  '',
  '',
  'dateCreated',
  'releaseDate',
  'subtitle',
  '',
  'analysisDataFilePath',
  'dateAdded',
  'djComment',
  'title',
  '',
  'fileName',
  'path'
]

function readTrack(db: UsbPdbContainer, row: UsbPdbRow) {
  if (db.u16(row, 0) !== 0x24) throw new Error('设备曲目记录类型不支持')
  const result: CatalogRow = {
    titleForSearch: '',
    artist_id_lyricist: 0,
    hasModified: 0,
    color_id: db.u8(row, 88),
    rating: db.u8(row, 89),
    fileType: db.u16(row, 90)
  }
  trackWords.forEach((key, i) => (result[key] = db.u32(row, 4 + i * 4)))
  trackShorts.forEach((key, i) => (result[key] = db.u16(row, 76 + i * 2)))
  trackText.forEach((key, i) => {
    if (!key) return
    const offset = db.u16(row, 94 + i * 2)
    if (key === 'isrc') {
      const raw = db.rawStringBytes(row, offset)
      if (raw[0] === 0x90 && raw[4] === 3) {
        if (
          raw.length !== 18 ||
          raw[17] !== 0 ||
          !raw.subarray(5, 17).every((b) => b >= 33 && b <= 126)
        )
          throw new Error('ISRC 无效')
        result[key] = raw.toString('ascii', 5, 17)
        return
      }
    }
    const text = db.string(row, offset)
    if (i >= 2 && i <= 4) {
      if (!/^\d*$/.test(text) || !Number.isSafeInteger(Number(text)))
        throw new Error('曲目更新计数无效')
      result[key] = Number(text)
    } else if (i === 6 || i === 7) {
      if (!['', 'ON', 'OFF'].includes(text)) throw new Error('曲目开关字段无效')
      result[key] = Number(text === 'ON')
    } else result[key] = text
  })
  return result
}
function readCue(db: UsbPdbContainer, row: UsbPdbRow) {
  const kind = db.u32(row, 40),
    end = db.u32(row, 12),
    start = db.u32(row, 28)
  if (
    row.end - row.offset !== 44 ||
    [0, 4, 16, 20].some((at) => db.u32(row, at)) ||
    (kind === 101
      ? end !== 0xffffffff && end <= start
      : kind > 8 || end !== start || db.u32(row, 8) || db.u32(row, 24))
  )
    throw new Error('设备 Cue 格式未验证')
  return {
    ...Object.fromEntries(catalogColumns.cue.map((field) => [field, 0])),
    cue_id: db.u32(row, 36),
    content_id: db.u32(row, 32),
    kind,
    // Bank pads have no Active Loop flag. Keep that distinction when creating
    // OneLibrary from an existing Device Library.
    isActiveLoop: kind === 101 ? null : 0,
    inUsec: start * 1000,
    outUsec: end === 0xffffffff ? -1 : end * 1000,
    cueComment: '',
    in150FramePerSec: db.u32(row, 24),
    out150FramePerSec: db.u32(row, 8)
  }
}

export function readDeviceCatalog(bytes: Buffer, extended?: Buffer): UsbCatalog {
  const db = new UsbPdbContainer(bytes)
  const ext = extended ? new UsbPdbContainer(extended) : undefined
  if (
    [0, 7, 8, 19].some((type) => !db.hasTable(type)) ||
    db.rows(19).length !== 1 ||
    db.tableTypes().some((type) => (type === 14 || type > 19) && db.rows(type).length) ||
    ext?.tableTypes().some((type) => ![3, 4, 6, 7].includes(type) && ext.rows(type).length) ||
    (ext?.rows(7).length ?? 0) > 1
  )
    throw new Error('旧曲库目录存在无法转换的记录')
  const content = db.rows(0).map((row) => readTrack(db, row))
  const named = (type: number, key: string, offset = 4) =>
    db.rows(type).map((row) => ({ [key]: db.u32(row, 0), name: db.string(row, offset) }))
  const metadata = readUsbPdbExportMetadata(db, db.rows(19)[0])
  const cue = db.rows(15).map((row) => readCue(db, row))
  const owners = new Map(cue.map((c) => [c.cue_id, c.content_id]))
  const result: UsbCatalog = {
    content,
    property: [
      {
        ...metadata,
        numberOfContents: content.length,
        backGroundColorType: 0,
        myTagMasterDBID: ext?.rows(7).length ? ext.u32(ext.rows(7)[0], 24) : 0,
        appName: 'rekordbox',
        appVersion: '70300'
      }
    ],
    genre: named(1, 'genre_id'),
    label: named(4, 'label_id'),
    key: named(5, 'key_id', 8),
    artist: db.rows(2).map((r) => ({
      artist_id: db.u32(r, 4),
      name: db.string(r, db.u8(r, 9)),
      nameForSearch: ''
    })),
    album: db.rows(3).map((r) => ({
      album_id: db.u32(r, 12),
      artist_id: db.u32(r, 8),
      name: db.string(r, db.u8(r, 21)),
      image_id: 0,
      isComplation: 0,
      nameForSearch: ''
    })),
    color: db.rows(6).map((r) => ({ color_id: db.u8(r, 4), name: db.string(r, 8) })),
    playlist: db.rows(7).map((r) => ({
      playlist_id: db.u32(r, 12),
      playlist_id_parent: db.u32(r, 0),
      sequenceNo: db.u32(r, 8),
      attribute: db.u32(r, 16),
      name: db.string(r, 20),
      image_id: 0
    })),
    playlist_content: db.rows(8).map((r) => ({
      playlist_id: db.u32(r, 8),
      sequenceNo: db.u32(r, 0),
      content_id: db.u32(r, 4)
    })),
    hotCueBankList: db.rows(9).map((r) => ({
      hotCueBankList_id: db.u32(r, 12),
      sequenceNo: db.u32(r, 8),
      name: db.string(r, 20),
      attribute: db.u32(r, 16),
      hotCueBankList_id_parent: db.u32(r, 0),
      image_id: 0
    })),
    hotCueBankList_cue: db.rows(10).map((r) => {
      if (owners.get(db.u32(r, 0)) !== db.u32(r, 8)) throw new Error('Bank Cue 与曲目不匹配')
      return { hotCueBankList_id: db.u32(r, 12), sequenceNo: db.u32(r, 4), cue_id: db.u32(r, 0) }
    }),
    cue,
    history: named(11, 'history_id')
      .sort((a, b) => Number(a.history_id) - Number(b.history_id))
      .map((row, i) => ({ ...row, sequenceNo: i + 1, attribute: 0, history_id_parent: 0 })),
    history_content: db.rows(12).map((r) => ({
      content_id: db.u32(r, 0),
      history_id: db.u32(r, 4),
      sequenceNo: db.u32(r, 8)
    })),
    image: db.rows(13).map((r) => ({ image_id: db.u32(r, 0), path: db.string(r, 4) })),
    menuItem: db
      .rows(16)
      .map((r) => ({ menuItem_id: db.u16(r, 0), kind: db.u16(r, 2), name: db.string(r, 4) })),
    category: db.rows(17).map((r) => ({
      category_id: db.u16(r, 2),
      menuItem_id: db.u16(r, 0),
      sequenceNo: db.u16(r, 6),
      isVisible: Number((db.u8(r, 5) & 1) === 0)
    })),
    sort: db.rows(18).map((r) => ({
      sort_id: db.u16(r, 2),
      menuItem_id: db.u16(r, 0),
      sequenceNo: db.u8(r, 5),
      isVisible: Number((db.u8(r, 4) & 1) === 0),
      isSelectedAsSubColumn: db.u8(r, 4) === 2 ? 1 : db.u16(r, 6)
    })),
    myTag: ext
      ? ext.rows(3).map((r) => ({
          myTag_id: ext.u32(r, 20),
          myTag_id_parent: ext.u32(r, 12),
          sequenceNo: ext.u32(r, 16),
          attribute: ext.u8(r, 27),
          name: ext.string(r, ext.u8(r, 29))
        }))
      : [],
    myTag_content: ext
      ? ext.rows(4).map((r) => ({ content_id: ext.u32(r, 4), myTag_id: ext.u32(r, 8) }))
      : [],
    recommendedLike: []
  }
  validateCatalog(result)
  return result
}
