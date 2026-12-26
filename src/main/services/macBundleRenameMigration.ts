import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { posix as path } from 'node:path'
import { app, shell } from 'electron'
import { log } from '../log'

export const MAC_LEGACY_BUNDLE_NAME = 'FRKB.app'
export const MAC_BRANDED_BUNDLE_NAME = 'Track Studio.app'
export const MAC_BUNDLE_ID = 'com.electron.frkb'

export const MAC_BUNDLE_MIGRATION_SKIP_ENV = 'FRKB_SKIP_BUNDLE_MIGRATION'
const LSREGISTER_PATH =
  '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister'

export const resolveMacBundlePathFromExecutable = (execPath: string): string =>
  path.resolve(path.dirname(execPath), '..', '..')

export interface MacBundleRenamePlan {
  sourceBundlePath: string
  targetBundlePath: string
}

export interface MacBundleRenamePlanOptions {
  platform: NodeJS.Platform
  isPackaged: boolean
  execPath: string
  args: string[]
  hasPendingOpenFiles: boolean
  exists: (targetPath: string) => boolean
  isWritableDirectory: (targetPath: string) => boolean
}

/**
 * 判断当前是否从旧包名 FRKB.app 运行且具备原地改名条件。
 * Finder 冷启动通过 open-file 事件传文件，argv 可能为空。文件还在内存队列中时，
 * 推迟到下次普通启动再改名，避免重启丢失本次打开请求。
 */
export const planMacBundleRename = (
  options: MacBundleRenamePlanOptions
): MacBundleRenamePlan | null => {
  if (options.platform !== 'darwin' || !options.isPackaged) return null
  if (options.hasPendingOpenFiles) return null
  if (options.args.some((arg) => !arg.startsWith('-psn_'))) return null

  const sourceBundlePath = resolveMacBundlePathFromExecutable(options.execPath)
  if (path.basename(sourceBundlePath) !== MAC_LEGACY_BUNDLE_NAME) return null
  if (sourceBundlePath === '/Volumes' || sourceBundlePath.startsWith('/Volumes/')) return null

  const parentDir = path.dirname(sourceBundlePath)
  if (!options.isWritableDirectory(parentDir)) return null

  const targetBundlePath = path.join(parentDir, MAC_BRANDED_BUNDLE_NAME)
  if (options.exists(targetBundlePath)) return null
  return { sourceBundlePath, targetBundlePath }
}

export const buildMacBundleRenameScript = (): string =>
  [
    'old_bundle="$1"',
    'new_bundle="$2"',
    'parent_pid="$3"',
    'i=0',
    'while kill -0 "$parent_pid" 2>/dev/null && [ "$i" -lt 150 ]; do',
    '  sleep 0.2',
    '  i=$((i + 1))',
    'done',
    'sleep 0.4',
    'if [ -x "' + LSREGISTER_PATH + '" ]; then',
    '  "' + LSREGISTER_PATH + '" -u "$old_bundle" >/dev/null 2>&1 || true',
    'fi',
    'moved=0',
    'attempt=0',
    'while [ ! -d "$new_bundle" ] && [ "$attempt" -lt 8 ]; do',
    '  if [ -d "$old_bundle" ] && /bin/mv "$old_bundle" "$new_bundle" 2>/dev/null; then',
    '    moved=1',
    '    break',
    '  fi',
    '  attempt=$((attempt + 1))',
    '  sleep 0.3',
    'done',
    'if [ "$moved" != "1" ]; then',
    '  /usr/bin/open "$old_bundle" --env ' +
      MAC_BUNDLE_MIGRATION_SKIP_ENV +
      '=1 >/dev/null 2>&1 || true',
    '  exit 0',
    'fi',
    'if [ -x "' + LSREGISTER_PATH + '" ]; then',
    '  "' + LSREGISTER_PATH + '" -f "$new_bundle" >/dev/null 2>&1 || true',
    'fi',
    '/usr/bin/open "$new_bundle" >/dev/null 2>&1 || true'
  ].join('\n')

const pathExists = (targetPath: string): boolean => fs.existsSync(targetPath)

const isWritableDirectory = (targetPath: string): boolean => {
  try {
    fs.accessSync(targetPath, fs.constants.W_OK)
    return true
  } catch {
    return false
  }
}

/**
 * 旧版更新到新版后，若仍从 FRKB.app 运行，则退出自身，交由脱离进程把应用包
 * 改名为 Track Studio.app 后重新启动。返回 true 表示调用方应立即退出。
 */
export const beginMacBundleRenameMigrationIfNeeded = (hasPendingOpenFiles: boolean): boolean => {
  if (process.platform !== 'darwin' || !app.isPackaged) return false
  if (process.env[MAC_BUNDLE_MIGRATION_SKIP_ENV] === '1') return false
  const plan = planMacBundleRename({
    platform: process.platform,
    isPackaged: app.isPackaged,
    execPath: process.execPath,
    args: process.argv.slice(1),
    hasPendingOpenFiles,
    exists: pathExists,
    isWritableDirectory
  })
  if (!plan) return false

  try {
    const child = spawn(
      '/bin/sh',
      [
        '-c',
        buildMacBundleRenameScript(),
        'track-studio-bundle-rename',
        plan.sourceBundlePath,
        plan.targetBundlePath,
        String(process.pid)
      ],
      { detached: true, stdio: 'ignore' }
    )
    if (!child.pid) return false
    child.on('error', (error) => {
      log.error('[macBundleRename] 迁移脚本启动失败', error)
    })
    child.unref()
    return true
  } catch (error) {
    log.error('[macBundleRename] 调度应用包重命名失败', error)
    return false
  }
}

export interface LegacyMacBundleCleanupOptions {
  platform: NodeJS.Platform
  isPackaged: boolean
  execPath: string
  exists: (targetPath: string) => boolean
  readBundleId: (bundlePath: string) => string
}

/**
 * 更新器直接把新包放成 Track Studio.app 时，旧目录里的 FRKB.app 可能残留。
 * 只有在同目录且 bundle id 相同的情况下才判定为可清理的旧包。
 */
export const planLegacyMacBundleCleanup = (
  options: LegacyMacBundleCleanupOptions
): string | null => {
  if (options.platform !== 'darwin' || !options.isPackaged) return null
  const currentBundlePath = resolveMacBundlePathFromExecutable(options.execPath)
  if (path.basename(currentBundlePath) !== MAC_BRANDED_BUNDLE_NAME) return null
  const legacyBundlePath = path.join(path.dirname(currentBundlePath), MAC_LEGACY_BUNDLE_NAME)
  if (!options.exists(legacyBundlePath)) return null
  if (options.readBundleId(legacyBundlePath) !== MAC_BUNDLE_ID) return null
  return legacyBundlePath
}

const readMacBundleId = (bundlePath: string): string => {
  try {
    const infoPath = path.join(bundlePath, 'Contents', 'Info.plist')
    const result = spawnSync(
      '/usr/bin/plutil',
      ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', infoPath],
      { encoding: 'utf8' }
    )
    return result.status === 0 ? String(result.stdout || '').trim() : ''
  } catch {
    return ''
  }
}

export const cleanupLegacyMacBundleIfNeeded = async (): Promise<void> => {
  const legacyBundlePath = planLegacyMacBundleCleanup({
    platform: process.platform,
    isPackaged: app.isPackaged,
    execPath: process.execPath,
    exists: pathExists,
    readBundleId: readMacBundleId
  })
  if (!legacyBundlePath) return
  try {
    await shell.trashItem(legacyBundlePath)
  } catch (error) {
    log.error('[macBundleRename] 清理旧版应用包失败', error)
    return
  }
  try {
    const currentBundlePath = resolveMacBundlePathFromExecutable(process.execPath)
    const child = spawn(LSREGISTER_PATH, ['-f', currentBundlePath], {
      detached: true,
      stdio: 'ignore'
    })
    child.on('error', () => {})
    child.unref()
  } catch {
    // LaunchServices 刷新失败不影响应用启动
  }
}
