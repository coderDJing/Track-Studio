import { afterEach, describe, expect, it, vi } from 'vitest'
import { getWindowsDriveProbeSnapshot, listWindowsRemovableVolumes } from './windowsDriveProbe'

const usbVolume = {
  driveType: 3,
  isUsb: true,
  volumeName: 'USB HDD',
  fileSystem: 'NTFS',
  size: 10,
  freeSpace: 5
}

afterEach(() => vi.useRealTimers())

describe('Windows removable volume enumeration', () => {
  it('returns mounted external volumes and ignores non-candidates', async () => {
    const result = await listWindowsRemovableVolumes({
      listWindowsDriveRoots: () => ['C:\\', 'E:\\', 'F:\\'],
      probeWindowsRemovableVolume: async (root) => (root === 'F:\\' ? usbVolume : null)
    })
    expect(result).toEqual({
      volumes: [{ root: 'F:\\', ...usbVolume }],
      failures: []
    })
  })

  it('retains available drives after a different drive fails', async () => {
    const result = await listWindowsRemovableVolumes({
      listWindowsDriveRoots: () => ['E:\\', 'F:\\'],
      probeWindowsRemovableVolume: async (root) => {
        if (root === 'F:\\') throw new Error('Windows error 5')
        return usbVolume
      }
    })
    expect(result).toEqual({
      volumes: [{ root: 'E:\\', ...usbVolume }],
      failures: [{ root: 'F:\\', error: 'Error: Windows error 5' }]
    })
    expect(getWindowsDriveProbeSnapshot()).toEqual([])
  })

  it('bounds the wait for a slow drive and reuses its pending query on refresh', async () => {
    vi.useFakeTimers()
    let finishSlowDrive!: (value: null) => void
    const slowDrive = new Promise<null>((resolve) => {
      finishSlowDrive = resolve
    })
    const native = {
      listWindowsDriveRoots: () => ['E:\\', 'F:\\'],
      probeWindowsRemovableVolume: vi.fn(async (root: string) =>
        root === 'E:\\' ? slowDrive : usbVolume
      )
    }
    const first = listWindowsRemovableVolumes(native)
    await vi.advanceTimersByTimeAsync(4000)
    const expected = {
      volumes: [{ root: 'F:\\', ...usbVolume }],
      failures: [{ root: 'E:\\', error: 'Error: Windows volume query timed out' }]
    }
    expect(await first).toEqual(expected)
    expect(await listWindowsRemovableVolumes(native)).toEqual(expected)
    expect(
      native.probeWindowsRemovableVolume.mock.calls.filter(([root]) => root === 'E:\\')
    ).toHaveLength(1)
    finishSlowDrive(null)
    await vi.advanceTimersByTimeAsync(0)
    expect(getWindowsDriveProbeSnapshot()).toEqual([])
  })
})
