import { describe, expect, it } from 'vitest'
import { buildWindowsRemovableDriveRows } from './deviceDetection'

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
