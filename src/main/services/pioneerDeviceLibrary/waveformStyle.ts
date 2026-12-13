import { open } from 'node:fs/promises'
import path from 'node:path'
import {
  normalizeRekordboxWaveformPreference,
  type RekordboxWaveformStyle
} from '../../../shared/rekordboxWaveform'

export function deviceWaveformStyle(data: Buffer): RekordboxWaveformStyle | undefined {
  if (
    data.length !== 140 ||
    data.readUInt32LE(0) !== 96 ||
    data.toString('latin1', 4, 15) !== 'PIONEER DJ\0' ||
    data.readUInt32LE(100) !== 32 ||
    data.readUInt32LE(104) !== 0x12345678 ||
    data.readUInt32LE(108) !== 1 ||
    data.readUInt16LE(138) !== 0
  )
    return
  // DEVSETTING.DAT 只对 32 字节设备设置区计算 CRC16/XMODEM。
  let crc = 0
  for (const value of data.subarray(104, 136)) {
    crc ^= value << 8
    for (let i = 0; i < 8; i++) crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xffff
  }
  if (crc !== data.readUInt16LE(136)) return
  switch (data[114]) {
    case 1:
      return 'blue'
    case 3:
      return 'rgb'
    case 4:
      return 'threeBand'
  }
}

export async function resolveDeviceWaveformStyle(
  root: string,
  value: unknown
): Promise<RekordboxWaveformStyle> {
  const preference = normalizeRekordboxWaveformPreference(value)
  if (preference !== 'usb') return preference
  const file = await open(path.join(root, 'PIONEER', 'DEVSETTING.DAT'), 'r').catch(() => null)
  if (!file) return 'rgb'
  try {
    const data = Buffer.alloc(141)
    const { bytesRead } = await file.read(data)
    return deviceWaveformStyle(data.subarray(0, bytesRead)) ?? 'rgb'
  } finally {
    await file.close()
  }
}
