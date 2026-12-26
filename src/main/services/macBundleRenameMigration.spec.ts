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
const legacyLaunch = {
  platform: 'darwin' as const,
  isPackaged: true,
  execPath: legacyExecPath,
  args: [],
  hasPendingOpenFiles: false,
  exists: () => false,
  isWritableDirectory: () => true
}

describe('macBundleRenameMigration', () => {
  it('resolves bundle root from executable path', () => {
    expect(resolveMacBundlePathFromExecutable(legacyExecPath)).toBe('/Applications/FRKB.app')
  })

  it('renames legacy FRKB.app when target does not exist and parent is writable', () => {
    const plan = planMacBundleRename(legacyLaunch)
    expect(plan).toEqual({
      sourceBundlePath: '/Applications/FRKB.app',
      targetBundlePath: `/Applications/${MAC_BRANDED_BUNDLE_NAME}`
    })
  })

  it('skips when target bundle already exists', () => {
    const plan = planMacBundleRename({
      ...legacyLaunch,
      exists: (target) => target.endsWith(MAC_BRANDED_BUNDLE_NAME)
    })
    expect(plan).toBeNull()
  })

  it('skips when launched with external arguments', () => {
    const plan = planMacBundleRename({
      ...legacyLaunch,
      args: ['/Users/demo/song.mp3']
    })
    expect(plan).toBeNull()
  })

  it.each([{ args: [] }, { args: ['-psn_0_12345'] }])(
    'defers a Finder open-file launch with argv $args until an ordinary launch',
    ({ args }) => {
      const launch = { ...legacyLaunch, args }
      expect(planMacBundleRename({ ...launch, hasPendingOpenFiles: true })).toBeNull()
      expect(planMacBundleRename(launch)).not.toBeNull()
    }
  )

  it('skips non-mac, non-packaged, read-only volume and unwritable parent', () => {
    expect(planMacBundleRename({ ...legacyLaunch, platform: 'win32' })).toBeNull()
    expect(planMacBundleRename({ ...legacyLaunch, isPackaged: false })).toBeNull()
    expect(planMacBundleRename({ ...legacyLaunch, isWritableDirectory: () => false })).toBeNull()
    expect(
      planMacBundleRename({
        ...legacyLaunch,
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
