import { describe, expect, it, vi } from 'vitest'
import {
  MAC_BRANDED_BUNDLE_NAME,
  MAC_LEGACY_BUNDLE_NAME,
  buildMacBundleRenameScript,
  planLegacyMacBundleCleanup,
  planMacBundleRename,
  resolveMacBundlePathFromExecutable
} from './macBundleRenameMigration'

vi.mock('electron', () => ({
  app: { isPackaged: false },
  shell: { trashItem: vi.fn() }
}))

vi.mock('../log', () => ({
  log: { error: vi.fn() }
}))

const legacyExecPath = '/Applications/FRKB.app/Contents/MacOS/Track Studio'
const brandedExecPath = '/Applications/Track Studio.app/Contents/MacOS/Track Studio'

describe('macBundleRenameMigration', () => {
  it('resolves bundle root from executable path', () => {
    expect(resolveMacBundlePathFromExecutable(legacyExecPath)).toBe('/Applications/FRKB.app')
  })

  it('renames legacy FRKB.app when target does not exist and parent is writable', () => {
    const plan = planMacBundleRename({
      platform: 'darwin',
      isPackaged: true,
      execPath: legacyExecPath,
      args: [],
      exists: () => false,
      isWritableDirectory: () => true
    })
    expect(plan).toEqual({
      sourceBundlePath: '/Applications/FRKB.app',
      targetBundlePath: `/Applications/${MAC_BRANDED_BUNDLE_NAME}`
    })
  })

  it('skips when target bundle already exists', () => {
    const plan = planMacBundleRename({
      platform: 'darwin',
      isPackaged: true,
      execPath: legacyExecPath,
      args: [],
      exists: (target) => target.endsWith(MAC_BRANDED_BUNDLE_NAME),
      isWritableDirectory: () => true
    })
    expect(plan).toBeNull()
  })

  it('skips when launched with external arguments', () => {
    const plan = planMacBundleRename({
      platform: 'darwin',
      isPackaged: true,
      execPath: legacyExecPath,
      args: ['/Users/demo/song.mp3'],
      exists: () => false,
      isWritableDirectory: () => true
    })
    expect(plan).toBeNull()
  })

  it('allows macOS process serial number argument', () => {
    const plan = planMacBundleRename({
      platform: 'darwin',
      isPackaged: true,
      execPath: legacyExecPath,
      args: ['-psn_0_12345'],
      exists: () => false,
      isWritableDirectory: () => true
    })
    expect(plan).not.toBeNull()
  })

  it('skips non-mac, non-packaged, read-only volume and unwritable parent', () => {
    const base = {
      platform: 'darwin' as NodeJS.Platform,
      isPackaged: true,
      execPath: legacyExecPath,
      args: [],
      exists: () => false,
      isWritableDirectory: () => true
    }
    expect(planMacBundleRename({ ...base, platform: 'win32' })).toBeNull()
    expect(planMacBundleRename({ ...base, isPackaged: false })).toBeNull()
    expect(planMacBundleRename({ ...base, isWritableDirectory: () => false })).toBeNull()
    expect(
      planMacBundleRename({
        ...base,
        execPath: `/Volumes/Track Studio/${MAC_LEGACY_BUNDLE_NAME}/Contents/MacOS/Track Studio`
      })
    ).toBeNull()
  })

  it('detects leftover legacy bundle beside branded bundle with same bundle id', () => {
    const legacyPath = planLegacyMacBundleCleanup({
      platform: 'darwin',
      isPackaged: true,
      execPath: brandedExecPath,
      exists: (target) => target.endsWith(MAC_LEGACY_BUNDLE_NAME),
      readBundleId: () => 'com.electron.frkb'
    })
    expect(legacyPath).toBe(`/Applications/${MAC_LEGACY_BUNDLE_NAME}`)
    expect(
      planLegacyMacBundleCleanup({
        platform: 'darwin',
        isPackaged: true,
        execPath: brandedExecPath,
        exists: (target) => target.endsWith(MAC_LEGACY_BUNDLE_NAME),
        readBundleId: () => 'com.example.other'
      })
    ).toBeNull()
  })

  it('builds a rename script that relaunches with skip flag on failure', () => {
    const script = buildMacBundleRenameScript()
    expect(script).toContain('/bin/mv "$old_bundle" "$new_bundle"')
    expect(script).toContain('--env FRKB_SKIP_BUNDLE_MIGRATION=1')
    expect(script).toContain('lsregister')
  })
})
