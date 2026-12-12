import fs from 'node:fs/promises'
import { usbRecovery } from './usbLocalRecovery'
import path from 'node:path'
import type {
  PioneerUsbWriteRequest,
  PioneerUsbWriteSummary
} from '../../../shared/pioneerUsbWrite'
import { baseName, oneName, pdbName, extName, catalogNames } from './usbCatalogFiles'
import {
  loadSyncDisk,
  planDisk,
  planTreeEdit,
  stageSyncCatalog,
  verifyResources
} from './usbSyncDisk'
import { type UsbReplacement, usbFileHash, resolveUsbFile } from './usbWriteFiles'
import { readSqlCatalog, catalogDigest } from './usbCatalog'
import { readDeviceCatalog } from './usbDeviceCatalog'
import { synchronizedCatalogs } from './usbReconcile'
import { readPioneerUsbUuid } from './usbIdentity'
import {
  removeDeviceLibraryHistory,
  removeOneLibraryHistoryCopy,
  stageUsbHistoryDeletion
} from './usbHistoryWrite'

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
  remember: Remember
) {
  const { libraryType, operation } = request
  if (libraryType === 'engineLibrary') throw new Error('无效的设备类型')
  const directory = path.join(root, 'PIONEER', 'rekordbox')
  const file = (name: string) => path.join(directory, name)
  const pdbPath = file(pdbName),
    extPath = file(extName),
    onePath = file(oneName),
    basePath = file(baseName)
  const before = new Map<string, string | null>()
  for (const name of catalogNames) before.set(file(name), await remember(file(name)))
  await remember(path.join(root, '.frkb-usb-id.json'))
  if (request.usbUuid && (await readPioneerUsbUuid(root)) !== request.usbUuid)
    throw new Error('设备已更换，请重新选择')
  const proof = await usbRecovery()?.checkpoint(root)
  const unified = !!before.get(basePath) || !!proof
  const clean = (target: string) =>
    ['-wal', '-journal', '-shm'].map((suffix) => target + suffix).filter((side) => before.get(side))
  for (const target of [onePath, basePath])
    for (const side of clean(target)) {
      if (!before.get(target) || (!side.endsWith('-shm') && (await fs.stat(side)).size))
        throw new Error('曲库存在未结束的数据库事务，请先用 rekordbox 正常弹出设备')
    }
  const summary = (replacements: UsbReplacement[], both = unified): PioneerUsbWriteSummary => ({
    libraries: both ? ['deviceLibrary', 'oneLibrary'] : [libraryType],
    deletedTrackCount: 0,
    deletedFiles: [],
    preservedSharedFileCount: 0,
    changedFileCount: replacements.length
  })
  const stagedOneLibrary = path.join(stage, oneName)
  let pdbBytes: Buffer | undefined
  let ready: PreparedCatalog | undefined
  if (operation.kind === 'manage-library' || operation.kind === 'edit-tree' || unified) {
    const disk = await loadSyncDisk(root, stage, remember, proof)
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
        if (report.revision !== management.revision || !report.actions.includes(management.action))
          throw new Error('曲库状态已变化，请重新预览')
        await verifyResources(root, catalog, remember)
        const output = await stageSyncCatalog(disk, catalog, management.action)
        ready = { ...output, summary: summary(output.replacements, true) }
      } else {
        if (!['unified', 'pending'].includes(report.state))
          throw new Error('请先核对曲库或恢复设备')
        if (report.state === 'pending') {
          const changes = await stageSyncCatalog(disk, catalog, 'sync')
          const next = (target: string) =>
            changes.replacements.find((item) => item.target === target)?.staged
          if (next(extPath)) throw new Error('请先补齐设备扩展曲库')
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
  } else if (operation.kind !== 'delete-history') {
    if (before.get(pdbPath)) pdbBytes = await fs.readFile(pdbPath)
    if (before.get(onePath)) {
      await fs.copyFile(onePath, stagedOneLibrary)
      if ((await usbFileHash(stagedOneLibrary)) !== before.get(onePath))
        throw new Error('OneLibrary 在复制期间发生变化')
    }
  }
  async function finalize(replacements: UsbReplacement[]) {
    const deletions = replacements.some((item) => item.target === onePath) ? clean(onePath) : []
    if (unified) {
      const device = replacements.find((item) => item.target === pdbPath)?.staged ?? pdbPath
      const ext = replacements.find((item) => item.target === extPath)?.staged ?? extPath
      const legacy = readDeviceCatalog(
        await fs.readFile(device),
        before.get(extPath) ? await fs.readFile(ext) : undefined
      )
      const sql = readSqlCatalog(stagedOneLibrary)
      if (!synchronizedCatalogs(legacy, sql)) throw new Error('保存后两套曲库的内容不一致')
      if (
        catalogDigest(sql) !== catalogDigest(readSqlCatalog(path.join(stage, 'source-' + baseName)))
      ) {
        replacements.push({ target: basePath, staged: stagedOneLibrary })
        deletions.push(...clean(basePath))
      }
    }
    return deletions
  }
  if (operation.kind === 'delete-history') {
    const target = libraryType === 'oneLibrary' ? onePath : pdbPath
    const hash = before.get(target)
    if (!hash) throw new Error('所选曲库不存在')
    let trackCount: number
    const replacements: UsbReplacement[] = []
    if (unified) {
      const old = removeDeviceLibraryHistory(pdbBytes!, operation)
      trackCount = removeOneLibraryHistoryCopy(stagedOneLibrary, root, operation)
      if (trackCount !== old.trackCount) throw new Error('两套曲库的历史成员不一致')
      const staged = path.join(stage, 'deleted-history.pdb')
      await fs.writeFile(staged, old.bytes)
      replacements.push({ target: pdbPath, staged }, { target: onePath, staged: stagedOneLibrary })
    } else {
      const output = await stageUsbHistoryDeletion(
        root,
        stage,
        target,
        hash,
        libraryType,
        operation
      )
      trackCount = output.trackCount
      replacements.push(output.replacement)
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
  return { ready, pdbPath, onePath, extPath, pdbBytes, stagedOneLibrary, unified, finalize }
}
