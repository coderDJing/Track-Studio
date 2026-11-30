import { app } from 'electron'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const CACHE_VERSION = 1
const CACHE_FILE = 'analysis-runtime-readiness.json'

export type AnalysisRuntimeReadinessFiles = {
  sitePackagesDir: string
  checkpointPath: string
}

export type AnalysisRuntimeReadinessCandidate = AnalysisRuntimeReadinessFiles & {
  runtimeDir: string
  pythonPath: string
}

type ReadinessRecord = {
  version: typeof CACHE_VERSION
  runtimeDir: string
  pythonPath: string
  fingerprint: string
}

const cachePath = () => path.join(app.getPath('userData'), CACHE_FILE)

const ignoreMissing = (error: unknown) => {
  if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error
  return null
}

const readMetadata = (file: string) => fs.promises.readFile(file, 'utf8').catch(ignoreMissing)

const stampFile = async (file: string) => {
  const stat = await fs.promises.stat(file).catch(ignoreMissing)
  return stat?.isFile() ? [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs] : null
}

const isNativeLibrary = (name: string) => /\.(?:dll|pyd|dylib|so(?:\.\d+)*)$/i.test(name)

const listNativeLibraries = async (dir: string) => {
  const names = await fs.promises.readdir(dir).catch(ignoreMissing)
  return (names ?? [])
    .filter(isNativeLibrary)
    .sort()
    .map((name) => path.join(dir, name))
}

export const fingerprintAnalysisRuntime = async (
  candidate: AnalysisRuntimeReadinessCandidate,
  probeCode: string,
  env: NodeJS.ProcessEnv
): Promise<string | null> => {
  const { pythonPath, runtimeDir, sitePackagesDir, checkpointPath } = candidate
  if (!path.isAbsolute(pythonPath) || !path.isAbsolute(runtimeDir)) return null
  // 外部 Python 路径指定的依赖不属于本地组件，无法用组件目录校验。
  if (env.PYTHONHOME || env.PYTHONPATH) return null

  try {
    const coreFiles = [
      pythonPath,
      checkpointPath,
      path.join(sitePackagesDir, 'beat_this', 'inference.py'),
      path.join(sitePackagesDir, 'torch', '__init__.py'),
      path.join(sitePackagesDir, 'soxr', '__init__.py'),
      path.join(sitePackagesDir, 'numpy', '__init__.py')
    ]
    const nativeDirs = [
      runtimeDir,
      path.join(runtimeDir, 'DLLs'),
      path.join(runtimeDir, 'Library', 'bin'),
      path.join(runtimeDir, 'lib'),
      path.join(sitePackagesDir, 'torch'),
      path.join(sitePackagesDir, 'torch', 'lib'),
      path.join(sitePackagesDir, 'soxr'),
      path.join(sitePackagesDir, 'numpy.libs'),
      path.join(sitePackagesDir, 'numpy', '.dylibs'),
      path.join(sitePackagesDir, 'numpy', '_core')
    ]
    const [core, metadata, nativeFiles] = await Promise.all([
      Promise.all(coreFiles.map(stampFile)),
      Promise.all(
        [
          '.frkb-runtime-meta.json',
          '.frkb-runtime-download.json',
          '.frkb-base-runtime-meta.json'
        ].map((name) => readMetadata(path.join(runtimeDir, name)))
      ),
      Promise.all(nativeDirs.map(listNativeLibraries))
    ])
    if (core.some((stamp) => stamp === null)) return null
    const native = await Promise.all(
      nativeFiles.flat().map(async (file) => [file, await stampFile(file)] as const)
    )
    if (native.some(([, stamp]) => stamp === null)) return null
    return createHash('sha256')
      .update(
        JSON.stringify([
          CACHE_VERSION,
          app.getVersion(),
          process.platform,
          process.arch,
          os.release(),
          probeCode,
          env.PATH,
          env.PYTHONNOUSERSITE,
          env.DYLD_LIBRARY_PATH,
          env.DYLD_FALLBACK_LIBRARY_PATH,
          coreFiles,
          core,
          metadata,
          native
        ])
      )
      .digest('hex')
  } catch {
    return null
  }
}

export const readAnalysisRuntimeReadiness = (): ReadinessRecord | null => {
  try {
    const record: Partial<ReadinessRecord> | null = JSON.parse(fs.readFileSync(cachePath(), 'utf8'))
    if (
      record?.version === CACHE_VERSION &&
      typeof record.runtimeDir === 'string' &&
      typeof record.pythonPath === 'string' &&
      typeof record.fingerprint === 'string' &&
      /^[a-f0-9]{64}$/.test(record.fingerprint)
    ) {
      return {
        version: CACHE_VERSION,
        runtimeDir: record.runtimeDir,
        pythonPath: record.pythonPath,
        fingerprint: record.fingerprint
      }
    }
  } catch {}
  return null
}

export const writeAnalysisRuntimeReadiness = (
  candidate: AnalysisRuntimeReadinessCandidate,
  fingerprint: string
) => {
  const { runtimeDir, pythonPath } = candidate
  const file = cachePath()
  const temp = `${file}.${randomUUID()}.tmp`
  try {
    const record: ReadinessRecord = { version: CACHE_VERSION, runtimeDir, pythonPath, fingerprint }
    fs.writeFileSync(temp, JSON.stringify(record), { flag: 'wx' })
    fs.renameSync(temp, file)
  } catch {
    try {
      fs.rmSync(temp, { force: true })
    } catch {}
  }
}

export const removeAnalysisRuntimeReadiness = () => {
  try {
    fs.rmSync(cachePath(), { force: true })
  } catch {}
}
