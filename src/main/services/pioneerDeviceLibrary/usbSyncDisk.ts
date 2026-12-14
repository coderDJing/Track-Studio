import { buildUsbComparison } from './usbSyncPreview'
import type { UsbSyncProof } from './usbLocalRecovery'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import {
  type UsbSyncReport,
  type UsbInspectionProgress,
  type UsbSyncChoice,
  type UsbSyncAction,
  type UsbTreeEdit
} from '../../../shared/pioneerUsbSync'
import {
  type UsbCatalog,
  catalogDigest,
  createSqlCatalog,
  patchSqlCatalog,
  readSqlCatalog,
  textField as s
} from './usbCatalog'
import { readDeviceCatalog } from './usbDeviceCatalog'
import { generateDevice, generateDeviceExtension } from './usbDeviceGeneration'
import { patchDeviceCatalog } from './usbCatalogPatch'
import { initialUsbMerge } from './usbInitialMerge'
import { reconcileUsbCatalog, synchronizedCatalogs } from './usbReconcile'
import { catalogTree, editUsbTree, storeTree } from './usbSyncTree'
import {
  assertUsbFileContainment,
  optionalUsbFileHash,
  usbAnalysisFamily,
  resolveUsbFile,
  usbFileHash,
  type UsbReplacement
} from './usbWriteFiles'

import { pdbName, extName, oneName, baseName, sidecars } from './usbCatalogFiles'
import { readUsbCatalogSources, UsbCatalogTransactionError } from './usbCatalogStage'
type Remember = (file: string) => Promise<string | null>
type Disk = {
  recoveredBase?: boolean
  legacyOne?: boolean
  unsupported?: boolean
  root: string
  stage: string
  directory: string
  hashes: Map<string, string | null>
  pdb?: Buffer
  ext?: Buffer
  device?: UsbCatalog
  one?: UsbCatalog
  base?: UsbCatalog
  errors: string[]
  revision: string
}
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))
export async function loadSyncDisk(
  root: string,
  stage: string,
  sources: Awaited<ReturnType<typeof readUsbCatalogSources>>,
  proof?: UsbSyncProof
): Promise<Disk> {
  const { directory, hashes } = sources
  const revision = createHash('sha256')
    .update(JSON.stringify([[...hashes], hashes.get(baseName) ? null : proof?.digest]))
    .digest('hex')
  const disk: Disk = { root, stage, directory, hashes, revision, errors: [] }
  for (const name of [pdbName, extName, oneName, baseName]) {
    if (!hashes.get(name)) continue
    const copy = path.join(stage, 'source-' + name)
    await sources.copy(name, copy)
    if (name === pdbName) disk.pdb = await fs.readFile(copy)
    else if (name === extName) disk.ext = await fs.readFile(copy)
    else
      try {
        disk[name === oneName ? 'one' : 'base'] = readSqlCatalog(copy, {
          snapshot: name === baseName,
          onLegacy: () => {
            disk.legacyOne = true
          }
        })
      } catch (error) {
        if (/未验证|无法识别|明文/.test(errorText(error))) disk.unsupported = true
        disk.errors.push(name + ' ' + errorText(error))
      }
  }
  if (disk.pdb)
    try {
      disk.device = readDeviceCatalog(disk.pdb, disk.ext)
    } catch (error) {
      if (/无法转换|未验证|不支持|unsupported/.test(errorText(error))) disk.unsupported = true
      disk.errors.push(pdbName + ' ' + errorText(error))
    }
  if (!disk.base && proof && !disk.unsupported) {
    const copy = path.join(stage, 'local-sync.db')
    await fs.copyFile(proof.file, copy)
    if ((await usbFileHash(copy)) !== proof.digest) throw new Error('本机共同快照校验失败')
    disk.base = readSqlCatalog(copy, { snapshot: true })
    disk.recoveredBase = true
    disk.revision = createHash('sha256')
      .update(disk.revision + proof.digest)
      .digest('hex')
  }
  return disk
}

export function planDisk(
  disk: Disk,
  choices: Record<string, UsbSyncChoice> = {},
  includeDetails = false
): { report: UsbSyncReport; catalog?: UsbCatalog } {
  const { device, one, base, hashes, revision } = disk
  const current = one ?? device ?? base
  const report: UsbSyncReport = {
    state: 'protected',
    actions: [],
    conflicts: [],
    revision,
    tracks: current?.content.length ?? 0,
    playlists: current?.playlist.filter((r) => !r.attribute).length ?? 0,
    detail: disk.errors.join('\n') || undefined
  }
  const result = (
    state: UsbSyncReport['state'],
    actions: UsbSyncAction[],
    catalog?: UsbCatalog
  ) => {
    return { report: { ...report, state, actions }, catalog }
  }
  if (!current || disk.unsupported) return { report }
  if (
    one &&
    ((disk.legacyOne && (base || hashes.get(baseName))) ||
      one.property[0].dbVersion !== '1000' ||
      one.property[0].appName !== 'rekordbox' ||
      one.property[0].appVersion !== '70300')
  ) {
    report.detail = '未验证的曲库版本组合'
    return { report }
  }
  try {
    if (!hashes.get(baseName) && !disk.recoveredBase) {
      if (disk.errors.length) return { report }
      if (!device || !one) return result('single', ['complete'], current)
      const plan = initialUsbMerge(device, one, choices)
      report.conflicts = plan.conflicts
      report.deviceOnly = plan.deviceOnly
      report.oneOnly = plan.oneOnly
      report.mergedTracks = plan.catalog.content.length
      if (includeDetails)
        buildUsbComparison(report, plan.conflicts, device, one, undefined, plan.ids)
      return result('separate', ['merge'], plan.catalog)
    }
    if (device && one && base) {
      // Missing extension can only be regenerated from a verified SQL pair.
      if (!disk.ext && catalogDigest(one) !== catalogDigest(base))
        throw new Error('缺少扩展库且两份 SQL 记录不一致')
      const projected = disk.ext
        ? device
        : readDeviceCatalog(disk.pdb!, generateDeviceExtension(one))
      const plan = reconcileUsbCatalog(projected, one, base, choices)
      report.conflicts = plan.conflicts
      if (includeDetails && plan.conflicts.length)
        buildUsbComparison(report, plan.conflicts, projected, one, base)
      if (disk.recoveredBase || !disk.ext) return result('repair', ['repair'], plan.catalog)
      return result(
        plan.conflicts.length ? 'conflict' : plan.changed ? 'pending' : 'unified',
        plan.changed || plan.conflicts.length ? ['sync'] : [],
        plan.catalog
      )
    }
    if (!base && device && one && synchronizedCatalogs(device, one))
      return result('repair', ['repair'], one)
    if (
      base &&
      (one || device || base.content.length > 0) &&
      (!one || catalogDigest(one) === catalogDigest(base)) &&
      (!device || synchronizedCatalogs(device, base))
    )
      return result('repair', ['repair'], base)
  } catch (error) {
    report.detail = errorText(error)
  }
  return { report }
}

export async function inspectUsbSync(
  root: string,
  proof?: UsbSyncProof,
  includeDetails = true,
  progress?: (update: UsbInspectionProgress) => void
): Promise<UsbSyncReport & { verifiedBase?: string }> {
  progress?.({ stage: 'catalog' })
  const stage = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-usb-inspect-'))
  try {
    const remember = async (file: string) => {
      await assertUsbFileContainment(root, file)
      return optionalUsbFileHash(file)
    }
    const sources = await readUsbCatalogSources(root, remember)
    const disk = await loadSyncDisk(root, stage, sources, proof)
    progress?.({ stage: 'compare' })
    const { report } = planDisk(disk, {}, includeDetails)
    if (includeDetails && report.state === 'separate')
      report.revision = await mergeReviewRevision(disk, remember, undefined, progress)
    progress?.({ stage: 'verify' })
    for (const [name, hash] of disk.hashes)
      if ((await remember(path.join(disk.directory, name))) !== hash)
        throw new Error('设备内容发生变化，请重新核对')
    const verifiedBase = ['unified', 'pending', 'conflict'].includes(report.state)
      ? disk.hashes.get(baseName)
      : undefined
    return verifiedBase ? { ...report, verifiedBase } : report
  } catch (error) {
    if (!(error instanceof UsbCatalogTransactionError)) throw error
    return {
      state: 'protected',
      detail: error.message,
      revision: '',
      actions: [],
      conflicts: [],
      tracks: 0,
      playlists: 0
    }
  } finally {
    await fs.rm(stage, { recursive: true, force: true })
  }
}

function catalogResources(root: string, catalogs: UsbCatalog[]) {
  const files = new Set<string>()
  const companions = new Set<string>()
  const audio = new Set<string>()
  for (const c of catalogs) {
    for (const row of c.content) {
      const track = resolveUsbFile(root, s(row, 'path'))
      audio.add(track)
      files.add(track)
      const name = s(row, 'analysisDataFilePath')
      if (!name) continue
      const analysis = resolveUsbFile(root, name)
      files.add(analysis)
      for (const file of usbAnalysisFamily(analysis)) companions.add(file)
    }
    for (const row of c.image) if (row.path) files.add(resolveUsbFile(root, s(row, 'path')))
  }
  return { files, companions, audio }
}

// 核对两份来源，避免用户选择不同分析文件后改变预览依据。仅在打开合并
// 对话框时读取资源，音频在确认后才计算全文摘要，交给提交和撤销流程复核。
export async function mergeReviewRevision(
  disk: Disk,
  remember: Remember,
  output?: UsbCatalog,
  progress?: (update: UsbInspectionProgress) => void
) {
  const { root, device, one } = disk
  if (!device || !one) throw new Error('缺少待合并的曲库')
  const { files, companions, audio } = catalogResources(root, [device, one])
  const required = output && catalogResources(root, [output]).files
  const digest = createHash('sha256').update(disk.revision)
  const paths = [...new Set([...files, ...companions])]
  const inspect = async (file: string) => {
    const relative = path.relative(root, file)
    const isAudio = audio.has(file)
    if (isAudio && !output) await assertUsbFileContainment(root, file)
    else {
      const hash = await remember(file)
      if (!hash && required?.has(file)) throw new Error('缺少曲库引用的文件 ' + relative)
      if (!isAudio) {
        return JSON.stringify([relative, hash])
      }
    }
    // 确认时在读取音频之后比对预览信息，防止计算摘要期间文件被换掉。
    const stat = await fs.lstat(file, { bigint: true })
    if (!stat.isFile()) throw new Error('音频文件无效 ' + relative)
    return JSON.stringify([relative, String(stat.size), String(stat.mtimeNs), String(stat.ctimeNs)])
  }
  // 预览限量并发读取，按原顺序计算摘要。写入前仍逐个核对并登记文件。
  const batchSize = output ? 1 : 4
  const total = paths.length
  progress?.({ stage: 'files', completed: 0, total })
  for (let i = 0; i < total; i += batchSize) {
    const batch = await Promise.allSettled(paths.slice(i, i + batchSize).map(inspect))
    for (const entry of batch) {
      if (entry.status === 'rejected') throw entry.reason
      digest.update(entry.value)
    }
    progress?.({ stage: 'files', completed: i + batch.length, total })
  }
  return digest.digest('hex')
}

export async function verifyResources(root: string, c: UsbCatalog, remember: Remember) {
  const { files, companions } = catalogResources(root, [c])
  for (const file of companions) if (!files.has(file)) await remember(file)
  for (const file of files)
    if (!(await remember(file))) throw new Error('缺少曲库引用的文件 ' + path.relative(root, file))
}

export async function stageSyncCatalog(
  disk: Disk,
  catalog: UsbCatalog,
  action: UsbSyncAction | 'edit',
  target: 'deviceLibrary' | 'oneLibrary' | 'both' = 'both'
) {
  const { hashes, directory, stage, device, one } = disk
  const replacements: UsbReplacement[] = [],
    deletions: string[] = []
  const put = async (name: string, staged: string) => {
    if ((await usbFileHash(staged)) === hashes.get(name)) return
    replacements.push({ target: path.join(directory, name), staged })
    for (const suffix of sidecars)
      if (hashes.get(name + suffix)) deletions.push(path.join(directory, name + suffix))
  }
  const write = async (name: string, data: Buffer) => {
    const file = path.join(stage, 'target-' + name)
    await fs.writeFile(file, data, { flag: 'wx' })
    await put(name, file)
  }
  if (target !== 'oneLibrary') {
    let bytes = disk.pdb,
      ext = disk.ext
    if (!device || !bytes || action === 'merge') {
      // Rebuilding the PDB must not overwrite a distinct Device Library name.
      const deviceName = device && s(device.property[0], 'deviceName')
      const generated = generateDevice(
        deviceName ? { ...catalog, property: [{ ...catalog.property[0], deviceName }] } : catalog
      )
      bytes = generated.device
      ext = generated.extended
    } else {
      if (!ext && target === 'both') ext = generateDeviceExtension(catalog)
      if (!synchronizedCatalogs(device, catalog)) bytes = patchDeviceCatalog(bytes, device, catalog)
    }
    if (!synchronizedCatalogs(readDeviceCatalog(bytes, ext), catalog))
      throw new Error('旧曲库保存后核对失败')
    await write(pdbName, bytes)
    if (ext) await write(extName, ext)
  }
  if (target !== 'deviceLibrary') {
    const convert = target === 'both' && disk.legacyOne
    const matches = !convert && one && catalogDigest(one) === catalogDigest(catalog)
    let sql = path.join(stage, 'source-' + oneName)
    if (!matches) {
      sql = path.join(stage, 'target-' + oneName)
      if (!convert && one && action !== 'merge') {
        await fs.copyFile(path.join(stage, 'source-' + oneName), sql)
        patchSqlCatalog(sql, one, catalog)
      } else createSqlCatalog(sql, catalog)
    }
    // 内容相同也可能已有 WAL 合入副本。主库和旁路文件必须在同一笔写入中处理。
    await put(oneName, sql)
    if (
      target === 'both' &&
      (disk.recoveredBase || !disk.base || catalogDigest(disk.base) !== catalogDigest(catalog))
    )
      await put(baseName, sql)
  }
  return { replacements, deletions }
}

export function planTreeEdit(
  disk: Disk,
  library: 'deviceLibrary' | 'oneLibrary',
  edit: UsbTreeEdit
) {
  const separate = !disk.hashes.get(baseName) && !disk.recoveredBase
  const plan = separate ? undefined : planDisk(disk)
  if (plan && !['pending', 'unified'].includes(plan.report.state))
    throw new Error('请先处理曲库同步或恢复')
  const c = plan?.catalog ?? (library === 'deviceLibrary' ? disk.device : disk.one)
  if (!c) throw new Error(disk.errors.join('\n') || '找不到所选曲库')
  const catalog = structuredClone(c)
  storeTree(catalog, editUsbTree(catalogTree(c), edit))
  return stageSyncCatalog(disk, catalog, 'edit', separate ? library : 'both')
}
