import { usbRecovery } from './usbLocalRecovery'
import { cachedUsbSyncState } from './usbSyncDetection'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import path = require('path')
import fs = require('fs-extra')
import iconv = require('iconv-lite')
import { log } from '../../log'
import type {
  PioneerDeviceLibraryProbe,
  PioneerDriveEjectFailureCode,
  PioneerDriveEjectResult,
  PioneerLibraryKind,
  PioneerRemovableDriveInfo
} from './types'
import { probeEngineLibrary } from '../engineDj/detection'
import { getPioneerDeviceWorkerPool } from './workerPool'
import { ensurePioneerUsbIdentity } from './usbIdentity'
import { catalogNames } from './usbCatalogFiles'
import { probeWindowsUsbWriteRoot } from './windowsUsbWriteProbe'
import {
  listWindowsRemovableVolumes,
  type MountedWindowsRemovableVolume
} from './windowsDriveProbe'

const execFileAsync = promisify(execFile)

type BaseDriveRow = {
  id: string
  name: string
  path: string
  volumeName: string
  fileSystem: string
  size: number
  freeSpace: number
  driveType: number | null
  driveTypeLabel: string
  isUsb: boolean
  isRemovable: boolean
  readOnly?: boolean
}

type RemovableDriveListing = { rows: BaseDriveRow[]; complete: boolean }

const DRIVE_EJECT_WAIT_MS = 6000
const DRIVE_EJECT_POLL_MS = 400
const WINDOWS_SHELL_EJECT_WAIT_MS = 1600
const REMOVABLE_DRIVE_CACHE_TTL_MS = 60_000
const INCOMPLETE_REMOVABLE_DRIVE_CACHE_TTL_MS = 15_000
const DRIVE_PROBE_LOG_INTERVAL_MS = 10 * 60 * 1000

const driveProbeLogAt = new Map<string, number>()

let removableDriveCache: {
  value: PioneerRemovableDriveInfo[]
  expiresAt: number
} | null = null
let removableDriveInflight: Promise<PioneerRemovableDriveInfo[]> | null = null

function isChineseLocale(): boolean {
  try {
    const locale = Intl.DateTimeFormat().resolvedOptions().locale || ''
    return /^zh(-|$)/i.test(locale)
  } catch {
    return false
  }
}

const normalizeDriveRoot = (value: string) => {
  const raw = String(value || '').trim()
  if (!raw) return ''
  if (process.platform === 'win32') {
    const match = raw.match(/^[A-Za-z]:/)
    if (match) {
      const drive = match[0].toUpperCase()
      return `${drive}/`
    }
  }
  const resolved = path.resolve(raw)
  return resolved.replace(/\\/g, '/')
}

const toSafeInt = (value: unknown) => {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed < 0) return 0
  return Math.round(parsed)
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const trimOutput = (value: unknown) => String(value || '').trim()

const decodeExecOutput = (value: unknown) => {
  if (Buffer.isBuffer(value)) {
    const decoded = iconv.decode(value, isChineseLocale() ? 'gbk' : 'utf8')
    return trimOutput(decoded)
  }
  return trimOutput(value)
}

const execFileBufferAsync = (
  file: string,
  args: string[],
  options: Record<string, unknown> = {}
): Promise<{ stdout: Buffer; stderr: Buffer }> =>
  new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      {
        ...options,
        encoding: 'buffer'
      },
      (error, stdout, stderr) => {
        const stdoutBuffer = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout || '')
        const stderrBuffer = Buffer.isBuffer(stderr) ? stderr : Buffer.from(stderr || '')
        if (error) {
          Object.assign(error, {
            stdout: stdoutBuffer,
            stderr: stderrBuffer
          })
          reject(error)
          return
        }
        resolve({
          stdout: stdoutBuffer,
          stderr: stderrBuffer
        })
      }
    )
  })

const extractExecErrorDetail = (error: unknown) => {
  const err = error as {
    stderr?: string | Buffer
    stdout?: string | Buffer
    message?: string
  }
  return (
    decodeExecOutput(err?.stderr) ||
    decodeExecOutput(err?.stdout) ||
    trimOutput(err?.message) ||
    'unknown error'
  )
}

const logDriveProbeError = (key: string, message: string, detail: unknown) => {
  const now = Date.now()
  const lastLoggedAt = driveProbeLogAt.get(key) || 0
  if (now - lastLoggedAt < DRIVE_PROBE_LOG_INTERVAL_MS) return
  driveProbeLogAt.set(key, now)
  log.error(message, detail)
}

const createDriveEjectFailure = (
  rootPath: string,
  code: PioneerDriveEjectFailureCode,
  detail = ''
): PioneerDriveEjectResult => ({
  success: false,
  path: normalizeDriveRoot(rootPath),
  code,
  detail: trimOutput(detail)
})

const createDriveEjectSuccess = (rootPath: string): PioneerDriveEjectResult => ({
  success: true,
  path: normalizeDriveRoot(rootPath)
})

const getWindowsDriveLetter = (rootPath: string) => {
  const normalized = normalizeDriveRoot(rootPath)
  const match = normalized.match(/^([A-Z]:)\//)
  return match?.[1] || ''
}

const quotePowerShellLiteral = (value: string) => String(value || '').replace(/'/g, "''")

const joinDriveEjectDetail = (...parts: Array<unknown>) =>
  Array.from(new Set(parts.map((part) => trimOutput(part)).filter((part) => part.length > 0))).join(
    ' | '
  )

type WindowsDeviceEjectAttempt = {
  level?: number
  cr?: number
  vetoType?: number
  vetoName?: string
}

type WindowsDeviceEjectScriptResult = {
  success?: boolean
  instanceId?: string
  attempts?: WindowsDeviceEjectAttempt[]
}

const parseJsonOutput = <T>(value: string): T | null => {
  try {
    return JSON.parse(value) as T
  } catch {
    return null
  }
}

const formatWindowsDeviceEjectAttempts = (attempts: WindowsDeviceEjectAttempt[] = []) =>
  attempts
    .map((attempt) => {
      const parts = [`level=${Number(attempt.level) || 0}`, `cr=${Number(attempt.cr) || 0}`]
      if (Number.isFinite(Number(attempt.vetoType)) && Number(attempt.vetoType) !== 0) {
        parts.push(`vetoType=${Number(attempt.vetoType)}`)
      }
      const vetoName = trimOutput(attempt.vetoName)
      if (vetoName) {
        parts.push(`veto=${vetoName}`)
      }
      return parts.join(', ')
    })
    .filter(Boolean)
    .join(' | ')

const EMPTY_PIONEER_PROBE: PioneerDeviceLibraryProbe = {
  hasPioneerFolder: false,
  hasRekordboxFolder: false,
  hasExportPdb: false,
  hasOneLibraryDb: false,
  hasUsbAnlzFolder: false,
  pioneerFolderPath: null,
  rekordboxFolderPath: null,
  exportPdbPath: null,
  oneLibraryDbPath: null,
  usbAnlzPath: null,
  libraryTypes: []
}

const collectPioneerLibraryTypes = (probe: {
  hasExportPdb?: boolean
  hasOneLibraryDb?: boolean
}): PioneerLibraryKind[] => {
  const result: PioneerLibraryKind[] = []
  if (probe?.hasExportPdb) {
    result.push('deviceLibrary')
  }
  if (probe?.hasOneLibraryDb) {
    result.push('oneLibrary')
  }
  return result
}

export const probePioneerDeviceLibraryRoot = async (
  rootPath: string
): Promise<PioneerDeviceLibraryProbe> => {
  const normalizedRoot = normalizeDriveRoot(rootPath)
  if (!normalizedRoot) {
    return { ...EMPTY_PIONEER_PROBE }
  }

  const pioneerFolderPath = path.join(normalizedRoot, 'PIONEER')
  const rekordboxFolderPath = path.join(pioneerFolderPath, 'rekordbox')
  const exportPdbPath = path.join(rekordboxFolderPath, 'export.pdb')
  const oneLibraryDbPath = path.join(rekordboxFolderPath, 'exportLibrary.db')
  const usbAnlzPath = path.join(pioneerFolderPath, 'USBANLZ')

  const [hasPioneerFolder, hasRekordboxFolder, hasExportPdb, hasOneLibraryDb, hasUsbAnlzFolder] =
    await Promise.all([
      fs.pathExists(pioneerFolderPath),
      fs.pathExists(rekordboxFolderPath),
      fs.pathExists(exportPdbPath),
      fs.pathExists(oneLibraryDbPath),
      fs.pathExists(usbAnlzPath)
    ])

  const libraryTypes = collectPioneerLibraryTypes({
    hasExportPdb,
    hasOneLibraryDb
  })
  return {
    hasPioneerFolder,
    hasRekordboxFolder,
    hasExportPdb,
    hasOneLibraryDb,
    hasUsbAnlzFolder,
    pioneerFolderPath: hasPioneerFolder ? pioneerFolderPath : null,
    rekordboxFolderPath: hasRekordboxFolder ? rekordboxFolderPath : null,
    exportPdbPath: hasExportPdb ? exportPdbPath : null,
    oneLibraryDbPath: hasOneLibraryDb ? oneLibraryDbPath : null,
    usbAnlzPath: hasUsbAnlzFolder ? usbAnlzPath : null,
    libraryTypes
  }
}

const convertPlistToJson = async <T>(input: string): Promise<T | null> => {
  return await new Promise((resolve, reject) => {
    const child = spawn('plutil', ['-convert', 'json', '-o', '-', '--', '-'], {
      stdio: ['pipe', 'pipe', 'pipe']
    })

    let stdout = ''
    let stderr = ''

    child.stdout.on('data', (chunk) => {
      stdout += String(chunk)
    })
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk)
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(stderr || `plutil exited with code ${code}`))
        return
      }
      try {
        resolve(JSON.parse(stdout || 'null') as T | null)
      } catch (error) {
        reject(error)
      }
    })

    child.stdin.write(input)
    child.stdin.end()
  })
}

const runMacPlistCommand = async (command: string, args: string[]) => {
  const { stdout } = await execFileAsync(command, args, {
    maxBuffer: 1024 * 1024 * 8
  })
  return await convertPlistToJson(String(stdout || ''))
}

export function buildWindowsRemovableDriveRows(
  volumes: readonly MountedWindowsRemovableVolume[]
): BaseDriveRow[] {
  return volumes.map((volume) => {
    const { root, volumeName, fileSystem, size, freeSpace, driveType, isUsb } = volume
    const id = root.slice(0, 2)
    return {
      id,
      name: volumeName.trim() || id,
      path: root.replaceAll('\\', '/'),
      volumeName: volumeName.trim(),
      fileSystem,
      size: toSafeInt(size),
      freeSpace: toSafeInt(freeSpace),
      driveTypeLabel: driveType === 2 ? 'removable' : 'fixed',
      driveType,
      isUsb,
      isRemovable: true
    }
  })
}

async function listWindowsRemovableDrives(): Promise<RemovableDriveListing> {
  try {
    const { volumes, failures } = await listWindowsRemovableVolumes()
    if (failures.length > 0) {
      logDriveProbeError(
        'native-volume-failed',
        '[pioneer-device-library] Windows volume probe failed',
        failures
      )
    }
    return { rows: buildWindowsRemovableDriveRows(volumes), complete: failures.length === 0 }
  } catch (error) {
    logDriveProbeError(
      'native-enumeration-failed',
      '[pioneer-device-library] Windows drive enumeration failed',
      error
    )
    return { rows: [], complete: false }
  }
}

async function listLinuxRemovableDrives(): Promise<BaseDriveRow[]> {
  try {
    const { stdout } = await execFileAsync(
      'lsblk',
      ['-J', '-b', '-o', 'NAME,RM,HOTPLUG,TRAN,MOUNTPOINT,LABEL,FSTYPE,SIZE'],
      {
        maxBuffer: 1024 * 1024 * 8
      }
    )
    const parsed = JSON.parse(String(stdout || '{}')) as {
      blockdevices?: Array<Record<string, unknown>>
    }

    const rows: BaseDriveRow[] = []
    const walk = (item: Record<string, unknown>) => {
      const mountpoint = typeof item?.mountpoint === 'string' ? item.mountpoint.trim() : ''
      const rm = Number(item?.rm) === 1
      const hotplug = Number(item?.hotplug) === 1
      const transport = String(item?.tran || '')
        .trim()
        .toLowerCase()
      const isUsb = transport === 'usb'
      if (mountpoint && (rm || hotplug || isUsb)) {
        const rootPath = normalizeDriveRoot(mountpoint)
        rows.push({
          id: String(item?.name || rootPath),
          name: String(item?.label || item?.name || rootPath).trim(),
          path: rootPath,
          volumeName: String(item?.label || '').trim(),
          fileSystem: String(item?.fstype || '').trim(),
          size: toSafeInt(item?.size),
          freeSpace: 0,
          driveType: null,
          driveTypeLabel: isUsb ? 'usb' : rm ? 'removable' : 'hotplug',
          isUsb,
          isRemovable: true
        })
      }
      const children = Array.isArray(item?.children) ? item.children : []
      for (const child of children) walk(child)
    }

    const devices = Array.isArray(parsed?.blockdevices) ? parsed.blockdevices : []
    for (const device of devices) walk(device)
    return rows
  } catch (error) {
    log.error('[pioneer-device-library] linux removable drive detection failed', error)
    return []
  }
}

async function listMacRemovableDrives(): Promise<BaseDriveRow[]> {
  try {
    const volumesRoot = '/Volumes'
    const exists = await fs.pathExists(volumesRoot)
    if (!exists) return []
    const entries = await fs.readdir(volumesRoot, { withFileTypes: true })
    const rows: BaseDriveRow[] = []
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const rootPath = normalizeDriveRoot(path.join(volumesRoot, entry.name))
      if (!rootPath) continue

      try {
        const info = (await runMacPlistCommand('diskutil', ['info', '-plist', rootPath])) as Record<
          string,
          unknown
        > | null
        const mountPoint = typeof info?.MountPoint === 'string' ? info.MountPoint.trim() : ''
        if (!mountPoint) continue

        const normalizedMountPoint = normalizeDriveRoot(mountPoint)
        if (normalizedMountPoint !== rootPath) continue

        const protocol = String(info?.BusProtocol || info?.Protocol || '').trim()
        const protocolLower = protocol.toLowerCase()
        if (info?.DiskImageKind || /disk image|virtual|network/.test(protocolLower)) continue
        const internal = Boolean(info?.Internal)
        const ejectable = Boolean(info?.Ejectable)
        const isUsb = protocolLower.includes('usb')
        const isRemovable =
          !internal &&
          (ejectable ||
            isUsb ||
            protocolLower.includes('firewire') ||
            protocolLower.includes('thunderbolt') ||
            protocolLower.includes('sd'))
        if (!isRemovable) continue

        const volumeName = String(
          info?.VolumeName || info?.MediaName || entry.name || normalizedMountPoint
        ).trim()
        const fileSystem = String(
          info?.FilesystemName || info?.FileSystemName || info?.FilesystemType || ''
        ).trim()
        rows.push({
          id: String(info?.DeviceIdentifier || normalizedMountPoint).trim() || normalizedMountPoint,
          name: volumeName || normalizedMountPoint,
          path: normalizedMountPoint,
          volumeName,
          fileSystem,
          size: toSafeInt(info?.TotalSize),
          freeSpace: toSafeInt(info?.FreeSpace),
          driveType: null,
          driveTypeLabel: protocol || (ejectable ? 'ejectable' : 'external'),
          readOnly: Boolean(
            info?.MediaReadOnly || info?.VolumeReadOnly || info?.Writable === false
          ),
          isUsb,
          isRemovable: true
        })
      } catch (error) {
        log.error('[pioneer-device-library] mac diskutil probe failed', {
          path: rootPath,
          error
        })
      }
    }
    return rows.sort((left, right) =>
      left.path.localeCompare(right.path, undefined, { sensitivity: 'base' })
    )
  } catch (error) {
    log.error('[pioneer-device-library] mac removable drive detection failed', error)
    return []
  }
}

async function listPlatformRemovableDrives(): Promise<RemovableDriveListing> {
  if (process.platform === 'win32') {
    return await listWindowsRemovableDrives()
  }
  if (process.platform === 'linux') {
    return { rows: await listLinuxRemovableDrives(), complete: true }
  }
  if (process.platform === 'darwin') {
    return { rows: await listMacRemovableDrives(), complete: true }
  }
  return { rows: [], complete: true }
}

const isDriveDetached = async (rootPath: string) => {
  const normalizedRoot = normalizeDriveRoot(rootPath)
  if (!normalizedRoot) return false

  try {
    const exists = await fs.pathExists(normalizedRoot)
    if (!exists) return true
  } catch {}

  const listed = await listPlatformRemovableDrives()
  if (!listed.complete) return false
  return !listed.rows.some((row) => normalizeDriveRoot(row.path) === normalizedRoot)
}

const waitForDriveDetach = async (rootPath: string, timeoutMs = DRIVE_EJECT_WAIT_MS) => {
  const normalizedRoot = normalizeDriveRoot(rootPath)
  if (!normalizedRoot) return false

  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await isDriveDetached(normalizedRoot)) return true
    await sleep(DRIVE_EJECT_POLL_MS)
  }

  return await isDriveDetached(normalizedRoot)
}

async function ejectWindowsRemovableDrive(rootPath: string): Promise<PioneerDriveEjectResult> {
  const normalizedRoot = normalizeDriveRoot(rootPath)
  const driveLetter = getWindowsDriveLetter(normalizedRoot)
  if (!driveLetter) {
    return createDriveEjectFailure(rootPath, 'INVALID_PATH')
  }

  const script = [
    "$ErrorActionPreference = 'Stop'",
    `$driveLetter = '${quotePowerShellLiteral(driveLetter)}'`,
    '$logicalDisk = Get-CimInstance Win32_LogicalDisk -Filter ("DeviceID = \'" + $driveLetter + "\'")',
    'if (-not $logicalDisk) { throw "WINDOWS_DRIVE_NOT_FOUND:$driveLetter" }',
    '$disk = Get-CimAssociatedInstance -InputObject $logicalDisk -Association Win32_LogicalDiskToPartition -ErrorAction Stop |',
    '  ForEach-Object {',
    '    Get-CimAssociatedInstance -InputObject $_ -Association Win32_DiskDriveToDiskPartition -ErrorAction Stop',
    '  } | Select-Object -First 1',
    'if (-not $disk) { throw "WINDOWS_DISK_ASSOCIATION_NOT_FOUND:$driveLetter" }',
    '$instanceId = [string]$disk.PNPDeviceID',
    'if (-not $instanceId) { throw "WINDOWS_PNP_DEVICE_ID_NOT_FOUND:$driveLetter" }',
    'Add-Type -TypeDefinition @"',
    'using System;',
    'using System.Runtime.InteropServices;',
    'using System.Text;',
    'public static class FrkbDeviceEjectNative {',
    '  [DllImport("CfgMgr32.dll", CharSet = CharSet.Unicode)]',
    '  public static extern uint CM_Locate_DevNodeW(out uint pdnDevInst, string pDeviceID, uint ulFlags);',
    '  [DllImport("CfgMgr32.dll", CharSet = CharSet.Unicode)]',
    '  public static extern uint CM_Get_Parent(out uint pdnDevInst, uint dnDevInst, uint ulFlags);',
    '  [DllImport("CfgMgr32.dll", CharSet = CharSet.Unicode)]',
    '  public static extern uint CM_Request_Device_EjectW(uint dnDevInst, out uint pVetoType, StringBuilder pszVetoName, int ulNameLength, uint ulFlags);',
    '}',
    '"@',
    '$devInst = 0',
    '$locateCr = [FrkbDeviceEjectNative]::CM_Locate_DevNodeW([ref]$devInst, $instanceId, 0)',
    'if ($locateCr -ne 0) { throw "WINDOWS_CM_LOCATE_FAILED:${locateCr}:${instanceId}" }',
    '$attempts = @()',
    'for ($level = 0; $level -lt 6 -and $devInst -ne 0; $level++) {',
    '  $vetoType = 0',
    '  $vetoName = New-Object System.Text.StringBuilder 512',
    '  $requestCr = [FrkbDeviceEjectNative]::CM_Request_Device_EjectW($devInst, [ref]$vetoType, $vetoName, $vetoName.Capacity, 0)',
    '  $attempts += [PSCustomObject]@{',
    '    level = $level',
    '    cr = $requestCr',
    '    vetoType = $vetoType',
    '    vetoName = $vetoName.ToString()',
    '  }',
    '  if ($requestCr -eq 0) {',
    '    [PSCustomObject]@{ success = $true; instanceId = $instanceId; attempts = $attempts } | ConvertTo-Json -Compress -Depth 6',
    '    exit',
    '  }',
    '  $parentDevInst = 0',
    '  $parentCr = [FrkbDeviceEjectNative]::CM_Get_Parent([ref]$parentDevInst, $devInst, 0)',
    '  if ($parentCr -ne 0 -or $parentDevInst -eq 0 -or $parentDevInst -eq $devInst) { break }',
    '  $devInst = $parentDevInst',
    '}',
    '[PSCustomObject]@{ success = $false; instanceId = $instanceId; attempts = $attempts } | ConvertTo-Json -Compress -Depth 6'
  ].join('\n')

  let scriptResult: WindowsDeviceEjectScriptResult | null = null
  let commandDetail = ''
  try {
    const { stdout } = await execFileBufferAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      {
        windowsHide: true,
        maxBuffer: 1024 * 1024 * 8
      }
    )
    scriptResult = parseJsonOutput<WindowsDeviceEjectScriptResult>(decodeExecOutput(stdout))
    if (!scriptResult) {
      commandDetail = 'WINDOWS_EJECT_RESULT_PARSE_FAILED'
    }
  } catch (error) {
    commandDetail = extractExecErrorDetail(error)
  }

  if (!commandDetail && scriptResult?.success) {
    const detached = await waitForDriveDetach(normalizedRoot, WINDOWS_SHELL_EJECT_WAIT_MS)
    if (detached) {
      return createDriveEjectSuccess(normalizedRoot)
    }
    return createDriveEjectFailure(
      rootPath,
      'EJECT_TIMEOUT',
      joinDriveEjectDetail(
        formatWindowsDeviceEjectAttempts(scriptResult.attempts),
        'CM_Request_Device_EjectW returned success but the drive is still mounted.'
      )
    )
  }

  const attemptDetail = formatWindowsDeviceEjectAttempts(scriptResult?.attempts || [])
  const detail = joinDriveEjectDetail(commandDetail, attemptDetail)
  if (detail) {
    return createDriveEjectFailure(rootPath, 'EJECT_COMMAND_FAILED', detail)
  }

  const detachedWithoutDetail = await waitForDriveDetach(
    normalizedRoot,
    WINDOWS_SHELL_EJECT_WAIT_MS
  )
  if (detachedWithoutDetail) {
    return createDriveEjectSuccess(normalizedRoot)
  }

  return createDriveEjectFailure(rootPath, 'EJECT_TIMEOUT', 'Device eject request timed out.')
}

async function ejectMacRemovableDrive(rootPath: string): Promise<PioneerDriveEjectResult> {
  const normalizedRoot = normalizeDriveRoot(rootPath)
  if (!normalizedRoot) {
    return createDriveEjectFailure(rootPath, 'INVALID_PATH')
  }

  try {
    await execFileAsync('diskutil', ['eject', normalizedRoot], {
      maxBuffer: 1024 * 1024 * 8
    })
  } catch (error) {
    return createDriveEjectFailure(rootPath, 'EJECT_COMMAND_FAILED', extractExecErrorDetail(error))
  }

  const detached = await waitForDriveDetach(normalizedRoot)
  if (!detached) {
    return createDriveEjectFailure(rootPath, 'EJECT_TIMEOUT')
  }

  return createDriveEjectSuccess(normalizedRoot)
}

const resolveLinuxBlockDeviceByMountPoint = async (rootPath: string) => {
  const normalizedRoot = normalizeDriveRoot(rootPath)
  if (!normalizedRoot) return ''
  const { stdout } = await execFileAsync('findmnt', ['-no', 'SOURCE', '--target', normalizedRoot], {
    maxBuffer: 1024 * 1024 * 2
  })
  return trimOutput(stdout)
}

const resolveLinuxBaseBlockDevice = async (devicePath: string) => {
  const normalizedDevicePath = trimOutput(devicePath)
  if (!normalizedDevicePath) return ''
  const { stdout } = await execFileAsync('lsblk', ['-no', 'PKNAME', normalizedDevicePath], {
    maxBuffer: 1024 * 1024 * 2
  })
  const parentName = trimOutput(stdout)
  if (!parentName) return normalizedDevicePath
  return parentName.startsWith('/dev/') ? parentName : `/dev/${parentName}`
}

async function ejectLinuxRemovableDrive(rootPath: string): Promise<PioneerDriveEjectResult> {
  const normalizedRoot = normalizeDriveRoot(rootPath)
  if (!normalizedRoot) {
    return createDriveEjectFailure(rootPath, 'INVALID_PATH')
  }

  let devicePath = ''
  try {
    devicePath = await resolveLinuxBlockDeviceByMountPoint(normalizedRoot)
    if (!devicePath) {
      return createDriveEjectFailure(
        rootPath,
        'EJECT_COMMAND_FAILED',
        `No block device found for mount point: ${normalizedRoot}`
      )
    }

    await execFileAsync('udisksctl', ['unmount', '-b', devicePath], {
      maxBuffer: 1024 * 1024 * 8
    })

    const baseDevicePath = await resolveLinuxBaseBlockDevice(devicePath)
    await execFileAsync('udisksctl', ['power-off', '-b', baseDevicePath || devicePath], {
      maxBuffer: 1024 * 1024 * 8
    })
  } catch (error) {
    return createDriveEjectFailure(rootPath, 'EJECT_COMMAND_FAILED', extractExecErrorDetail(error))
  }

  const detached = await waitForDriveDetach(normalizedRoot)
  if (!detached) {
    return createDriveEjectFailure(rootPath, 'EJECT_TIMEOUT')
  }

  return createDriveEjectSuccess(normalizedRoot)
}

// Only classify volumes returned by the native removable-drive enumeration.
// Existing library detection is independent of initial setup eligibility.
export function isPlainUsbVolume(
  row: BaseDriveRow,
  platform = process.platform,
  systemDrive = process.env.SystemDrive
) {
  if (!row.isRemovable || row.readOnly || !row.size || !row.fileSystem.trim()) return false
  if (platform === 'win32')
    return (
      !!systemDrive &&
      /^[a-z]:\/$/i.test(row.path) &&
      row.path.slice(0, 2).toUpperCase() !== systemDrive.toUpperCase() &&
      (row.driveType === 2 || (row.driveType === 3 && row.isUsb))
    )
  return platform === 'darwin' && /^\/Volumes\/[^/]+$/.test(row.path)
}

// Only ENOENT represents an absent directory. Do not offer to initialize a
// damaged library, an inaccessible folder, or a directory junction.
export async function canInitializePioneerLibrary(root: string) {
  const volume = await fs.lstat(root).catch(() => null)
  if (!volume?.isDirectory() || volume.isSymbolicLink()) return false
  const pioneer = path.join(root, 'PIONEER')
  const directory = path.join(pioneer, 'rekordbox')
  try {
    for (const folder of [pioneer, directory]) {
      const info = await fs.lstat(folder)
      if (!info.isDirectory() || info.isSymbolicLink()) return false
    }
    const names = new Set((await fs.readdir(directory)).map((name) => name.toLowerCase()))
    return !catalogNames.some((name) => names.has(name.toLowerCase()))
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT'
  }
}

/** A compatibility check must not create or hide identity markers on the drive. */
export async function readPioneerVolumeFormat(rootPath: string): Promise<string> {
  const normalizedRoot = normalizeDriveRoot(rootPath)
  const listed = await listPlatformRemovableDrives()
  return (
    listed.rows.find((row) => normalizeDriveRoot(row.path) === normalizedRoot)?.fileSystem ?? ''
  )
}

/** Import eligibility is checked independently of the selected renderer icon. */
export async function readUsbImportVolume(rootPath: string) {
  const normalizedRoot = normalizeDriveRoot(rootPath)
  const listed = await listPlatformRemovableDrives()
  const volume = listed.rows.find((row) => normalizeDriveRoot(row.path) === normalizedRoot)
  if (!volume || !isPlainUsbVolume(volume)) throw new Error('请选择可写入的外接 U 盘')
  const pioneer = await probePioneerDeviceLibraryRoot(rootPath)
  if (!pioneer.libraryTypes.length) {
    const engine = await probeEngineLibrary(rootPath, (root) =>
      getPioneerDeviceWorkerPool().readLegacyEngineVersion(root)
    )
    if (
      engine.available ||
      engine.legacyEngineVersion ||
      !(await canInitializePioneerLibrary(rootPath))
    )
      throw new Error('请先核对设备上已有的曲库')
  }
  return volume.fileSystem
}

/** Write preflight must not create/hide identity markers while enumerating volumes. */
export async function isPioneerUsbWriteRoot(rootPath: string): Promise<boolean> {
  if (process.platform !== 'win32' && process.platform !== 'darwin') return false
  const normalizedRoot = normalizeDriveRoot(rootPath)
  if (process.platform === 'win32') return (await probeWindowsUsbWriteRoot(normalizedRoot)).eligible
  const listed = await listPlatformRemovableDrives()
  return listed.rows.some(
    (row) => normalizeDriveRoot(row.path) === normalizedRoot && (row.isUsb || row.isRemovable)
  )
}

export async function listPioneerRemovableDrives(
  forceRefresh = false
): Promise<PioneerRemovableDriveInfo[]> {
  if (!forceRefresh && removableDriveCache && removableDriveCache.expiresAt > Date.now()) {
    return removableDriveCache.value
  }
  if (removableDriveInflight) return await removableDriveInflight

  const request = (async () => {
    const listed = await listPlatformRemovableDrives()
    const baseRows = listed.rows

    const results: PioneerRemovableDriveInfo[] = []
    const probe = async (baseRow: BaseDriveRow) => {
      try {
        const pioneer = await probePioneerDeviceLibraryRoot(baseRow.path)
        let engineLibraryUuid: string | undefined
        const engine = await probeEngineLibrary(baseRow.path, (root) =>
          getPioneerDeviceWorkerPool().readLegacyEngineVersion(root)
        )
        if (engine.available) {
          try {
            engineLibraryUuid = await getPioneerDeviceWorkerPool().readEngineIdentity(baseRow.path)
          } catch (error) {
            logDriveProbeError(baseRow.path, '[engine-dj] read drive identity failed', error)
          }
        }
        const syncExists =
          pioneer.rekordboxFolderPath &&
          (await fs.pathExists(path.join(pioneer.rekordboxFolderPath, 'exportSyncCore.db')))
        // The first import may have been interrupted before publishing either
        // catalog. Keep the recovery action reachable even on such a drive.
        const isDevice = Boolean(
          pioneer.libraryTypes.length ||
          syncExists ||
          (await usbRecovery()?.hasPending(baseRow.path))
        )
        const isPioneerImportCandidate =
          !isDevice &&
          !engine.available &&
          !engine.legacyEngineVersion &&
          isPlainUsbVolume(baseRow) &&
          (await canInitializePioneerLibrary(baseRow.path))
        const identity = isDevice ? await ensurePioneerUsbIdentity(baseRow.path) : null
        const sync = isDevice
          ? await cachedUsbSyncState(
              baseRow.path,
              identity?.uuid ?? '',
              forceRefresh,
              usbRecovery()
            )
          : undefined
        const syncState = sync?.state
        results.push({
          ...baseRow,
          syncState,
          syncDetail: sync?.detail,
          engineLibraryUuid,
          legacyEngineVersion: engine.legacyEngineVersion,
          frkbUsbUuid: identity?.uuid || undefined,
          frkbUsbIdFilePath: identity?.filePath || undefined,
          frkbUsbIdPersisted: identity?.persisted,
          isPioneerDeviceLibrary: isDevice,
          isPioneerImportCandidate,
          supportedLibraryTypes:
            syncState === 'unified' ||
            syncState === 'pending' ||
            syncState === 'conflict' ||
            (!pioneer.libraryTypes.length && isDevice)
              ? ['oneLibrary']
              : pioneer.libraryTypes,
          pioneer
        })
      } catch (error) {
        log.error('[pioneer-device-library] pioneer probe failed', {
          path: baseRow.path,
          error
        })
        results.push({
          ...baseRow,
          isPioneerDeviceLibrary: false,
          supportedLibraryTypes: [],
          pioneer: { ...EMPTY_PIONEER_PROBE }
        })
      }
    }

    for (let i = 0; i < baseRows.length; i += 3)
      await Promise.all(baseRows.slice(i, i + 3).map(probe))
    const sorted = results.sort((left, right) =>
      left.path.localeCompare(right.path, undefined, { sensitivity: 'base' })
    )
    removableDriveCache = {
      value: sorted,
      expiresAt:
        Date.now() +
        (listed.complete ? REMOVABLE_DRIVE_CACHE_TTL_MS : INCOMPLETE_REMOVABLE_DRIVE_CACHE_TTL_MS)
    }
    return sorted
  })()
  removableDriveInflight = request
  try {
    return await request
  } finally {
    if (removableDriveInflight === request) removableDriveInflight = null
  }
}

export async function ejectPioneerRemovableDrive(
  rootPath: string
): Promise<PioneerDriveEjectResult> {
  const normalizedRoot = normalizeDriveRoot(rootPath)
  if (!normalizedRoot) {
    return createDriveEjectFailure(rootPath, 'INVALID_PATH')
  }

  let result: PioneerDriveEjectResult
  if (process.platform === 'win32') {
    result = await ejectWindowsRemovableDrive(normalizedRoot)
  } else if (process.platform === 'darwin') {
    result = await ejectMacRemovableDrive(normalizedRoot)
  } else if (process.platform === 'linux') {
    result = await ejectLinuxRemovableDrive(normalizedRoot)
  } else {
    result = createDriveEjectFailure(normalizedRoot, 'UNSUPPORTED_PLATFORM', process.platform)
  }

  if (!result.success) {
    log.error('[pioneer-device-library] eject removable drive failed', {
      rootPath: normalizedRoot,
      code: result.code,
      detail: result.detail
    })
  }

  removableDriveCache = null

  return result
}
