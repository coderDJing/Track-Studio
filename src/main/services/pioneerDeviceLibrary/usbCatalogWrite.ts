import fs from 'node:fs/promises'
import { usbRecovery } from './usbLocalRecovery'
import path from 'node:path'
import type {
  PioneerUsbWriteRequest,
  PioneerUsbWriteSummary
} from '../../../shared/pioneerUsbWrite'
import { baseName, oneName, pdbName, extName, sidecars } from './usbCatalogFiles'
import { readUsbCatalogSources } from './usbCatalogStage'
import {
  loadSyncDisk,
  mergeReviewRevision,
  planDisk,
  planTreeEdit,
  stageSyncCatalog,
  verifyResources
} from './usbSyncDisk'
import { type UsbReplacement, resolveUsbFile, usbFileHash } from './usbWriteFiles'
import { readSqlCatalog, catalogDigest, createSqlCatalog } from './usbCatalog'
import { readDeviceCatalog } from './usbDeviceCatalog'
import { alignVerifiedUsbSort } from './usbPdbSettings'
import { UsbPdbContainer } from './usbPdbContainer'
import { synchronizedCatalogs } from './usbReconcile'
import { readPioneerUsbUuid } from './usbIdentity'
import { removeDeviceLibraryHistory, removeOneLibraryHistoryCopy } from './usbHistoryWrite'

type Remember = (file: string) => Promise<string | null>
type PreparedCatalog = {
  replacements: UsbReplacement[]
  deletions: string[]
  summary: PioneerUsbWriteSummary
}
export async function prepareUsbCatalog(
  root: string,
  stage: string,
  request: PioneerUsbWriteRequest,
  remember: Remember,
  dependencies?: Set<string>
) {
  const { libraryType, operation } = request
  if (libraryType === 'engineLibrary') throw new Error('无效的设备类型')
  const sources = await readUsbCatalogSources(root, remember)
  const { directory, hashes } = sources
  const file = (name: string) => path.join(directory, name)
  const pdbPath = file(pdbName),
    extPath = file(extName),
    onePath = file(oneName),
    basePath = file(baseName)
  await remember(path.join(root, '.frkb-usb-id.json'))
  if (request.usbUuid && (await readPioneerUsbUuid(root)) !== request.usbUuid)
    throw new Error('设备已更换，请重新选择')
  const proof = await usbRecovery()?.checkpoint(root)
  const unified = !!hashes.get(baseName) || !!proof
  const clean = (name: string) =>
    sidecars.filter((suffix) => hashes.get(name + suffix)).map((suffix) => file(name + suffix))
  const summary = (replacements: UsbReplacement[], both = unified): PioneerUsbWriteSummary => ({
    libraries: both ? ['deviceLibrary', 'oneLibrary'] : [libraryType],
    deletedTrackCount: 0,
    deletedFiles: [],
    preservedSharedFileCount: 0,
    changedFileCount: replacements.length
  })
  const stagedOneLibrary = path.join(stage, oneName)
  // Read-only salvage must never become the input for a catalog rewrite.
  let validated: Buffer | undefined
  const validate = (bytes: Buffer) => {
    if (bytes === validated) return
    const native: typeof import('rust_package') = require('rust_package')
    native.validatePioneerExport(bytes)
    validated = bytes
  }
  let pdbBytes: Buffer | undefined
  let ready: PreparedCatalog | undefined
  if (operation.kind === 'manage-library' || operation.kind === 'edit-tree' || unified) {
    const disk = await loadSyncDisk(root, stage, sources, proof)
    if (disk.device && disk.pdb) validate(disk.pdb)
    if (unified && operation.kind !== 'manage-library') {
      if (disk.one && disk.device) {
        const prior = new Map(
          disk.one.content.map((row) => [row.content_id, row.analysisDataFilePath])
        )
        for (const row of disk.device.content) {
          if (prior.get(row.content_id) === row.analysisDataFilePath) continue
          for (const name of [row.analysisDataFilePath, prior.get(row.content_id)]) {
            if (typeof name !== 'string' || !name || !(await remember(resolveUsbFile(root, name))))
              throw new Error('分析文件路径已改变且无法核对')
          }
        }
      }
    }
    if (operation.kind === 'edit-tree') {
      const output = await planTreeEdit(disk, libraryType, operation.edit)
      ready = { ...output, summary: summary(output.replacements) }
    } else {
      const management = operation.kind === 'manage-library' ? operation : undefined
      const { report, catalog } = planDisk(disk, management?.choices)
      if (!catalog || report.conflicts.length)
        throw new Error(report.detail ?? '请在 U 盘菜单中核对曲库冲突')
      if (management) {
        if (!report.actions.includes(management.action))
          throw new Error('曲库状态已变化，请重新预览')
        const resource = async (file: string) => {
          const known = hashes.has(path.basename(file)) && path.dirname(file) === directory
          if (!known && file !== path.join(root, '.frkb-usb-id.json')) dependencies?.add(file)
          return remember(file)
        }
        const revision =
          management.action === 'merge'
            ? await mergeReviewRevision(disk, resource, catalog)
            : report.revision
        if (revision !== management.revision) throw new Error('曲库状态已变化，请重新预览')
        if (management.action !== 'merge') await verifyResources(root, catalog, resource)
        const output = await stageSyncCatalog(disk, catalog, management.action)
        ready = { ...output, summary: summary(output.replacements, true) }
      } else {
        if (!['unified', 'pending'].includes(report.state))
          throw new Error('请先核对曲库或恢复设备')
        if (report.state === 'pending') {
          const changes = await stageSyncCatalog(disk, catalog, 'sync')
          const next = (target: string) =>
            changes.replacements.find((item) => item.target === target)?.staged
          const companion = next(extPath)
          if (
            companion &&
            (!disk.ext ||
              !(await fs.readFile(companion)).equals(UsbPdbContainer.closeCompanion(disk.ext)))
          ) {
            throw new Error('请先补齐设备扩展曲库')
          }
          pdbBytes = next(pdbPath) ? await fs.readFile(next(pdbPath)!) : disk.pdb
          await fs.copyFile(
            next(onePath) ?? path.join(stage, 'source-' + oneName),
            stagedOneLibrary
          )
        } else {
          pdbBytes = disk.pdb
          await fs.copyFile(path.join(stage, 'source-' + oneName), stagedOneLibrary)
        }
      }
    }
  } else {
    const history = operation.kind === 'delete-history'
    if (hashes.get(pdbName) && (!history || libraryType === 'deviceLibrary'))
      pdbBytes = await fs.readFile(pdbPath)
    if (hashes.get(oneName) && (!history || libraryType === 'oneLibrary' || sources.hasOneWal))
      await sources.copy(oneName, stagedOneLibrary)
  }
  if (pdbBytes) validate(pdbBytes)
  async function finalize(replacements: UsbReplacement[]) {
    const deletions = replacements.some((item) => item.target === onePath) ? clean(oneName) : []
    const device = replacements.find((item) => item.target === pdbPath)?.staged
    const extension = replacements.find((item) => item.target === extPath)?.staged
    let companion: Buffer | undefined =
      hashes.get(extName) && (unified || device)
        ? await fs.readFile(extension ?? extPath)
        : undefined
    if (device && companion && !extension) {
      const closed = UsbPdbContainer.closeCompanion(companion)
      if (closed !== companion) {
        const staged = path.join(stage, 'closed-' + extName)
        await fs.writeFile(staged, closed, { flag: 'wx' })
        replacements.push({ target: extPath, staged })
        companion = closed
      }
    }
    if (unified) {
      let legacyOne = false
      const sql = readSqlCatalog(stagedOneLibrary, {
        onLegacy: () => {
          legacyOne = true
        }
      })
      const base = readSqlCatalog(path.join(stage, 'source-' + baseName))
      const bytes = await fs.readFile(device ?? pdbPath)
      const checked = device ? alignVerifiedUsbSort(bytes, sql, base) : bytes
      if (device && checked !== bytes) {
        validate(checked)
        await fs.writeFile(device, checked)
      }
      const legacy = readDeviceCatalog(checked, companion)
      if (!synchronizedCatalogs(legacy, sql)) throw new Error('保存后两套曲库的内容不一致')
      if (catalogDigest(sql) !== catalogDigest(base)) {
        // A managed six-column OneLibrary must never replace the eight-column snapshot.
        const staged = legacyOne ? path.join(stage, baseName) : stagedOneLibrary
        if (legacyOne) createSqlCatalog(staged, sql)
        replacements.push({ target: basePath, staged })
        deletions.push(...clean(baseName))
      }
    }
    return deletions
  }
  if (operation.kind === 'delete-history') {
    if (!hashes.get(libraryType === 'oneLibrary' ? oneName : pdbName))
      throw new Error('所选曲库不存在')
    let trackCount = 0
    const replacements: UsbReplacement[] = []
    if (unified || libraryType === 'deviceLibrary') {
      const old = removeDeviceLibraryHistory(pdbBytes!, operation)
      trackCount = old.trackCount
      const staged = path.join(stage, 'deleted-history.pdb')
      await fs.writeFile(staged, old.bytes)
      replacements.push({ target: pdbPath, staged })
    }
    if (unified || libraryType === 'oneLibrary') {
      const count = removeOneLibraryHistoryCopy(stagedOneLibrary, root, operation)
      if (unified && trackCount !== count) throw new Error('两套曲库的历史成员不一致')
      trackCount = count
      replacements.push({ target: onePath, staged: stagedOneLibrary })
    }
    const deletions = await finalize(replacements)
    ready = {
      replacements,
      deletions,
      summary: {
        ...summary(replacements),
        deletedHistory: { name: operation.expectedName, trackCount }
      }
    }
  }
  // 仅改 ANLZ 时不能因为暂存副本合入了 WAL 就重写原库。同步改动仍须与合入后的原始内容比较。
  const oneSourceHash =
    sources.hasOneWal && !ready
      ? await usbFileHash(unified ? path.join(stage, 'source-' + oneName) : stagedOneLibrary)
      : hashes.get(oneName)
  return {
    ready,
    pdbPath,
    onePath,
    extPath,
    pdbBytes,
    stagedOneLibrary,
    oneSourceHash,
    unified,
    finalize
  }
}
