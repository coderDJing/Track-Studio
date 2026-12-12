import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { expect, it } from 'vitest'

// SQLCipher is built against Electron's ABI. The fixture creates a private volume.
it('round-trips independent, merged, repaired and restored encrypted libraries', () => {
  const child = spawnSync(
    require('electron') as string,
    ['--require', 'tsx/cjs', path.join(import.meta.dirname, 'usbSync.fixture.ts')],
    {
      cwd: process.cwd(),
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      encoding: 'utf8',
      windowsHide: true,
      timeout: 180000
    }
  )
  expect(child.error).toBeUndefined()
  expect(child.status, child.stderr).toBe(0)
}, 185000)
