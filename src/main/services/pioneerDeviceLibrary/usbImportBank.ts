import type { UsbImportBank, UsbImportInput } from '../../../shared/usbImport'
import { readBankHotCues } from './compatibility/slots'
import {
  catalogColumns,
  catalogIndex,
  numberField as n,
  textField as s,
  type CatalogRow,
  type UsbCatalog
} from './usbCatalog'
import { nextNumber } from './usbImportCatalog'
import { fileKey } from './usbImportIdentity'
import type { ImportMedia } from './usbImportMedia'

const validPad = (slot: number) => Number.isInteger(slot) && slot >= 0 && slot < 8

export function validateImportCueOptions(input: UsbImportInput) {
  if (input.hotCueAutoLoad !== undefined && typeof input.hotCueAutoLoad !== 'boolean')
    throw new Error('Hot Cue 自动载入选项无效')
  const bank = input.hotCueBank
  if (bank === undefined) return
  if (
    !bank ||
    typeof bank.name !== 'string' ||
    !bank.name ||
    bank.name.length > 255 ||
    bank.name.trim() !== bank.name ||
    /[\\/\x00-\x1f\ud800-\udfff]/u.test(bank.name) ||
    !Array.isArray(bank.slots) ||
    !bank.slots.length ||
    bank.slots.length > 8
  )
    throw new Error('请输入有效的 Hot Cue Bank 名称并选择 1 至 8 个槽位')
  const pads = new Set<number>()
  for (const item of bank.slots) {
    if (
      !item ||
      !validPad(item.slot) ||
      pads.has(item.slot) ||
      !validPad(item.hotCueSlot) ||
      !input.filePaths.includes(item.filePath)
    )
      throw new Error('Hot Cue Bank 槽位无效、重复或不属于本批歌曲')
    pads.add(item.slot)
  }
}

type BankPoint = { sequenceNo: number; content_id: number; inUsec: number; outUsec: number }

function addBank(c: UsbCatalog, name: string, points: BankPoint[]) {
  const matches = c.hotCueBankList.filter(
    (r) =>
      !n(r, 'hotCueBankList_id_parent') &&
      s(r, 'name').normalize('NFC').toLowerCase() === name.toLowerCase()
  )
  if (matches.length) {
    const bank = matches[0]
    const rows = c.hotCueBankList_cue.filter((r) => r.hotCueBankList_id === bank.hotCueBankList_id)
    const cues = catalogIndex(c.cue, 'cue_id')
    if (
      matches.length !== 1 ||
      n(bank, 'attribute') ||
      s(bank, 'name').normalize('NFC') !== name ||
      rows.length !== points.length ||
      points.some((point) => {
        const link = rows.find((r) => r.sequenceNo === point.sequenceNo)
        const cue = link && cues.get(n(link, 'cue_id'))
        return (
          !cue ||
          cue.kind !== 101 ||
          cue.content_id !== point.content_id ||
          cue.inUsec !== point.inUsec ||
          cue.outUsec !== point.outUsec
        )
      })
    )
      throw new Error('设备中已有同名但内容不同的 Hot Cue Bank，请另取名称')
    return
  }

  const hotCueBankList_id = nextNumber(c.hotCueBankList, 'hotCueBankList_id')
  const sequenceNo = c.hotCueBankList.reduce(
    (v, r) => (n(r, 'hotCueBankList_id_parent') ? v : Math.max(v, n(r, 'sequenceNo') + 1)),
    0
  )
  if (sequenceNo > 0xffffffff) throw new Error('Hot Cue Bank 顺序超出范围')
  c.hotCueBankList.push({
    hotCueBankList_id,
    sequenceNo,
    name,
    attribute: 0,
    hotCueBankList_id_parent: 0,
    image_id: 0
  })
  let next = nextNumber(c.cue, 'cue_id')
  for (const { sequenceNo, content_id, inUsec, outUsec } of points) {
    if (next > 0xffffffff) throw new Error('Hot Cue Bank 标点编号已用尽')
    const cue_id = next++
    // Native kind 101 stores time and frame offsets only. Ordinary A–H color,
    // comments, quantized length and Active Loop remain in each track's ANLZ.
    c.cue.push({
      ...Object.fromEntries(catalogColumns.cue.map((key) => [key, 0])),
      cue_id,
      content_id,
      kind: 101,
      cueComment: '',
      isActiveLoop: null,
      inUsec,
      outUsec,
      in150FramePerSec: Math.floor((inUsec * 3) / 20000),
      out150FramePerSec: outUsec === -1 ? 0 : Math.floor((outUsec * 3) / 20000)
    })
    c.hotCueBankList_cue.push({ hotCueBankList_id, cue_id, sequenceNo })
  }
}

type BankSource = Pick<ImportMedia, 'existing' | 'cues'> & {
  source: Pick<ImportMedia['source'], 'file'>
}

export async function addImportBank(
  root: string,
  bank: UsbImportBank,
  c: UsbCatalog,
  media: BankSource[],
  members: number[],
  rows: Map<number, CatalogRow>
) {
  const points: BankPoint[] = []
  const cached = new Map<number, Awaited<ReturnType<typeof readBankHotCues>>>()
  for (const { slot, filePath, hotCueSlot } of [...bank.slots].sort((a, b) => a.slot - b.slot)) {
    const i = media.findIndex((m) => m.source.file === filePath)
    if (i < 0) throw new Error('Hot Cue Bank 的来源曲目已变化，请重新选择')
    const item = media[i]
    const content_id = members[i]
    let start: number, end: number
    if (item.existing) {
      // Reused audio keeps its device cues. Resolve separately on independent
      // libraries, as both the track ID and the analysis path can differ.
      let pads = cached.get(content_id)
      if (!pads) {
        const row = rows.get(content_id)!
        pads = await readBankHotCues(root, s(row, 'analysisDataFilePath'), fileKey(s(row, 'path')))
        cached.set(content_id, pads)
      }
      const cue = pads.get(hotCueSlot)
      if (!cue || (cue.type !== 1 && cue.type !== 2))
        throw new Error('所选曲库中没有对应的 Hot Cue')
      start = cue.start
      end = cue.type === 2 ? cue.end : -1
      if (cue.type === 2 && end === 0xffffffff) throw new Error('Hot Cue Bank 循环缺少终点')
    } else {
      const cue = item.cues?.hotCues.find((p) => p.slot === hotCueSlot)
      if (!cue) throw new Error('本地曲目缺少对应的 Hot Cue，请重新预览')
      start = Math.round(cue.sec * 1000)
      end = cue.loopEndSec === undefined ? -1 : Math.round(cue.loopEndSec * 1000)
    }
    if (start < 0 || start >= 0xffffffff || (end !== -1 && (end <= start || end >= 0xffffffff)))
      throw new Error('Hot Cue Bank 标点时间无效')
    points.push({
      sequenceNo: slot + 1,
      content_id,
      inUsec: start * 1000,
      outUsec: end === -1 ? -1 : end * 1000
    })
  }
  addBank(c, bank.name.normalize('NFC'), points)
}
