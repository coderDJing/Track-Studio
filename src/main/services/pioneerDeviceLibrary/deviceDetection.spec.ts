import { describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {
  buildWindowsRemovableDriveRows,
  canInitializePioneerLibrary,
  isPlainUsbVolume
} from './deviceDetection'

describe('buildWindowsRemovableDriveRows', () => {
  it('preserves removable media and USB hard disks regardless of their Windows drive type', () => {
    const rows = buildWindowsRemovableDriveRows([
      {
        root: 'E:\\',
        driveType: 2,
        isUsb: false,
        volumeName: '',
        fileSystem: 'FAT32',
        size: 10,
        freeSpace: 4
      },
      {
        root: 'G:\\',
        driveType: 3,
        isUsb: true,
        volumeName: 'USB HDD',
        fileSystem: 'NTFS',
        size: 30,
        freeSpace: 6
      }
    ])
    expect(rows).toMatchObject([
      {
        id: 'E:',
        path: 'E:/',
        name: 'E:',
        driveType: 2,
        driveTypeLabel: 'removable',
        isUsb: false,
        isRemovable: true
      },
      {
        id: 'G:',
        path: 'G:/',
        name: 'USB HDD',
        driveType: 3,
        driveTypeLabel: 'fixed',
        isUsb: true,
        isRemovable: true
      }
    ])
  })
})

describe('uninitialized USB volumes', () => {
  const [disk] = buildWindowsRemovableDriveRows([
    {
      root: 'E:\\',
      driveType: 3,
      isUsb: true,
      volumeName: 'Test',
      fileSystem: 'exFAT',
      size: 20,
      freeSpace: 10
    }
  ])
  it('admits USB fixed disks and removable media, excluding system, network and invalid roots', () => {
    expect(isPlainUsbVolume(disk, 'win32', 'C:')).toBe(true)
    expect(isPlainUsbVolume({ ...disk, driveType: 2, isUsb: false }, 'win32', 'C:')).toBe(true)
    for (const changes of [
      { driveType: 4 },
      { path: 'c:/' },
      { path: 'E:/other' },
      { isUsb: false },
      { size: 0 },
      { fileSystem: '' },
      { readOnly: true }
    ])
      expect(isPlainUsbVolume({ ...disk, ...changes }, 'win32', 'C:')).toBe(false)
    expect(isPlainUsbVolume({ ...disk, path: '/Volumes/Music' }, 'darwin')).toBe(true)
    expect(isPlainUsbVolume({ ...disk, path: '/' }, 'darwin')).toBe(false)
    expect(isPlainUsbVolume({ ...disk, path: '/Volumes/Music/Folder' }, 'darwin')).toBe(false)
  })

  it('does not create files and rejects orphaned catalogs or a redirected parent', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'usb-candidate-'))
    try {
      await fs.writeFile(path.join(root, 'notes.txt'), 'keep')
      expect(await canInitializePioneerLibrary(root)).toBe(true)
      expect(await canInitializePioneerLibrary(path.join(root, 'missing'))).toBe(false)
      expect(await fs.readdir(root)).toEqual(['notes.txt'])
      const folder = path.join(root, 'PIONEER', 'rekordbox')
      await fs.mkdir(folder, { recursive: true })
      expect(await canInitializePioneerLibrary(root)).toBe(true)
      for (const orphan of ['exportExt.pdb', 'exportLibrary.db-wal', 'exportSyncCore.db']) {
        await fs.writeFile(path.join(folder, orphan), 'data')
        expect(await canInitializePioneerLibrary(root)).toBe(false)
        await fs.unlink(path.join(folder, orphan))
      }
      await fs.rmdir(folder)
      const target = path.join(root, 'unrelated')
      await fs.mkdir(target)
      await fs.symlink(target, folder, 'junction')
      expect(await canInitializePioneerLibrary(root)).toBe(false)
      await fs.unlink(folder)
    } finally {
      await fs.rm(root, { recursive: true, force: true })
    }
  })
})
