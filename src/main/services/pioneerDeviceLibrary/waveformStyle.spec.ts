import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { deviceWaveformStyle, resolveDeviceWaveformStyle } from './waveformStyle'

function deviceSettings(color: number, crc: number) {
  const data = Buffer.alloc(140)
  data[0] = 96
  data.write('PIONEER DJ', 4)
  data[100] = 32
  data.set([0x78, 0x56, 0x34, 0x12, 1, 0, 0, 0, 1, 1, color, 1, 1, 1], 104)
  data.writeUInt16LE(crc, 136)
  return data
}

describe('rekordbox 设备波形设置', () => {
  it('只识别校验正确的设备设置', () => {
    expect(deviceWaveformStyle(deviceSettings(1, 0xd016))).toBe('blue')
    expect(deviceWaveformStyle(deviceSettings(3, 0x0ba6))).toBe('rgb')
    expect(deviceWaveformStyle(deviceSettings(4, 0x1a8f))).toBe('threeBand')
    expect(deviceWaveformStyle(deviceSettings(1, 0x1a8f))).toBeUndefined()
    expect(deviceWaveformStyle(Buffer.alloc(100))).toBeUndefined()
  })
  it('跟随当前设备，手选样式不改写设备', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'wave-style-'))
    try {
      await mkdir(path.join(root, 'PIONEER'))
      const file = path.join(root, 'PIONEER', 'DEVSETTING.DAT')
      expect(await resolveDeviceWaveformStyle(root, 'usb')).toBe('rgb')
      const data = deviceSettings(1, 0xd016)
      await writeFile(file, data)
      expect(await resolveDeviceWaveformStyle(root, 'usb')).toBe('blue')
      expect(await resolveDeviceWaveformStyle(root, 'threeBand')).toBe('threeBand')
      expect(await readFile(file)).toEqual(data)
      await writeFile(file, deviceSettings(4, 0x1a8f))
      expect(await resolveDeviceWaveformStyle(root, undefined)).toBe('threeBand')
      await writeFile(file, deviceSettings(4, 0))
      expect(await resolveDeviceWaveformStyle(root, 'usb')).toBe('rgb')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
