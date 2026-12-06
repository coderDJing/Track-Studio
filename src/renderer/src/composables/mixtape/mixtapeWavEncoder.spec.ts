import { expect, it, vi } from 'vitest'
import { encodeAudioBufferToWav } from './mixtapeWavEncoder'
vi.mock('@renderer/utils/translate', () => ({ t: (s: string) => s }))
const samples = new Float32Array([1.25, -1.5, 0.0625])
const audio = {
  numberOfChannels: 1,
  length: samples.length,
  sampleRate: 48000,
  getChannelData: () => samples
}
it('writes IEEE float WAV including sample count, headroom and interleaved channels', async () => {
  const bytes = await encodeAudioBufferToWav(audio, 2, { bitDepth: 32 })
  const v = new DataView(bytes.buffer as ArrayBuffer)
  const tag = (offset: number) => String.fromCharCode(...bytes.slice(offset, offset + 4))
  expect([v.getUint16(20, true), v.getUint16(34, true)]).toEqual([3, 32])
  expect([tag(38), v.getUint32(46, true), tag(50), v.getUint32(54, true)]).toEqual([
    'fact',
    3,
    'data',
    24
  ])
  expect(v.getUint32(4, true)).toBe(bytes.byteLength - 8)
  expect(Array.from({ length: 6 }, (_, i) => v.getFloat32(58 + 4 * i, true))).toEqual([
    1.25, 1.25, -1.5, -1.5, 0.0625, 0.0625
  ])
})
it.each([16, 24] as const)('keeps %i-bit PCM output compatible', async (depth) => {
  const b = await encodeAudioBufferToWav(audio, 1, { bitDepth: depth }),
    v = new DataView(b.buffer as ArrayBuffer)
  expect(v.getUint16(20, true)).toBe(1)
  expect(v.getUint16(34, true)).toBe(depth)
  expect(String.fromCharCode(...b.slice(36, 40))).toBe('data')
  expect(v.getUint32(40, true)).toBe((samples.length * depth) / 8)
  expect(b.length % 2).toBe(0)
})
