import fs from 'node:fs/promises'
import path from 'node:path'
import * as LibraryCacheDb from '../../libraryCacheDb'
import type { ExternalAnalysisContext } from '../../libraryCacheDb'
import type { DjFrkbAnalysisSource } from '../../../shared/djFrkbAnalysis'

export type ResolvedDjFrkbSource = {
  rootPath: string
}

export const parseDjFrkbSource = (value: unknown): DjFrkbAnalysisSource | null => {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  if (record.kind !== 'usb') return null
  const rootPath = typeof record.rootPath === 'string' ? record.rootPath.trim() : ''
  const libraryType = record.libraryType
  if (
    !rootPath ||
    !path.isAbsolute(rootPath) ||
    (libraryType !== 'deviceLibrary' &&
      libraryType !== 'oneLibrary' &&
      libraryType !== 'engineLibrary')
  )
    return null
  return { kind: 'usb', rootPath, libraryType }
}

/** 校验 U 盘根目录可访问并登记为随盘分析根目录（不主动创建任何文件）。 */
export async function resolveDjFrkbSource(
  source: DjFrkbAnalysisSource,
  options?: { requireWritableDir?: boolean }
): Promise<ResolvedDjFrkbSource | null> {
  const rootPath = path.resolve(source.rootPath)
  try {
    const stat = await fs.stat(rootPath)
    if (!stat.isDirectory()) return null
    if (options?.requireWritableDir) {
      await fs.access(rootPath, fs.constants.R_OK | fs.constants.W_OK)
    }
  } catch {
    return null
  }
  LibraryCacheDb.registerUsbResidentRoot(rootPath)
  return { rootPath }
}

export const resolveDjFrkbRelativePath = (
  source: ResolvedDjFrkbSource,
  filePath: string
): string => {
  const raw = String(filePath || '').trim()
  if (!raw || !path.isAbsolute(raw)) return ''
  const relative = path.relative(source.rootPath, path.resolve(raw))
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return ''
  return relative.replace(/\\/g, '/')
}

export const buildDjFrkbContext = (
  source: ResolvedDjFrkbSource,
  filePath: string
): ExternalAnalysisContext | null =>
  LibraryCacheDb.buildUsbResidentContext(source.rootPath, filePath)

/** 登记分析上下文：后续分析管线会把结果写入 <rootPath>/.frkb/analysis/。 */
export function registerDjFrkbContexts(source: ResolvedDjFrkbSource, filePaths: string[]) {
  LibraryCacheDb.registerUsbResidentRoot(source.rootPath)
  let registered = 0
  for (const filePath of filePaths) {
    const context = buildDjFrkbContext(source, filePath)
    if (context && LibraryCacheDb.registerExternalAnalysisContext(context)) registered += 1
  }
  return registered
}
