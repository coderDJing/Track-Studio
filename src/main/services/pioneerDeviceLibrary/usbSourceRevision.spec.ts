import {
  appendFile,
  copyFile,
  mkdir,
  mkdtemp,
  rename,
  rm,
  unlink,
  writeFile
} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { readPioneerUsbSourceRevision } from './usbSourceRevision'

// On Windows, device detection looks at a drive letter's root. The fixture uses a temp folder.
vi.mock('./deviceDetection', () => ({
  probePioneerDeviceLibraryRoot: (root: string) => ({
    exportPdbPath: path.join(root, 'PIONEER', 'rekordbox', 'export.pdb'),
    oneLibraryDbPath: path.join(root, 'PIONEER', 'rekordbox', 'exportLibrary.db')
  })
}))

it('requires the mounted USB identity and tracks changes to each supported database', async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'frkb-usb-source-'))
  const original = path.join(temp, 'first-mount')
  const moved = path.join(temp, 'second-mount')
  const uuid = 'c40aac66-5fdc-4c57-9828-2c2bf33ea2fa'
  try {
    const database = path.join(original, 'PIONEER', 'rekordbox')
    await mkdir(database, { recursive: true })
    await writeFile(path.join(original, '.frkb-usb-id.json'), JSON.stringify({ uuid }))
    await writeFile(path.join(database, 'export.pdb'), 'PDB')
    await copyFile(path.join(database, 'export.pdb'), path.join(database, 'exportLibrary.db'))
    const device = await readPioneerUsbSourceRevision(original, 'deviceLibrary', uuid)
    const oneLibrary = await readPioneerUsbSourceRevision(original, 'oneLibrary', uuid)
    expect(device).toBeTruthy()
    expect(oneLibrary).toBeTruthy()
    expect(await readPioneerUsbSourceRevision(original, 'deviceLibrary', 'different')).toBe('')
    await writeFile(path.join(database, 'exportLibrary.db-wal'), 'updated')
    expect(await readPioneerUsbSourceRevision(original, 'oneLibrary', uuid)).not.toBe(oneLibrary)
    expect(await readPioneerUsbSourceRevision(original, 'deviceLibrary', uuid)).not.toBe(device)
    const revised = await readPioneerUsbSourceRevision(original, 'deviceLibrary', uuid)
    await appendFile(path.join(database, 'export.pdb'), 'updated')
    expect(await readPioneerUsbSourceRevision(original, 'deviceLibrary', uuid)).not.toBe(revised)
    await rename(original, moved)
    expect(await readPioneerUsbSourceRevision(original, 'deviceLibrary', uuid)).toBe('')
    expect(await readPioneerUsbSourceRevision(moved, 'deviceLibrary', uuid)).toBeTruthy()
    await unlink(path.join(moved, '.frkb-usb-id.json'))
    expect(await readPioneerUsbSourceRevision(moved, 'deviceLibrary', '')).toBe('')
    expect(
      await readPioneerUsbSourceRevision(moved, 'deviceLibrary', '', { allowUnidentified: true })
    ).toBeTruthy()
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})
