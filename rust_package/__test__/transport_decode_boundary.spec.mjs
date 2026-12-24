// In rust_package run yarn test __test__/transport_decode_boundary.spec.mjs
import test from 'ava'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import rust from '../index.js'

test('bounded PCM reads stop on an exact decoder frame without reading the next frame', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'frkb-pcm-boundary-'))
  try {
    const file = path.join(dir, 'silence.wav')
    const rate = 48000
    const bytes = Buffer.alloc(44 + rate * 4)
    bytes.write('RIFF')
    bytes.writeUInt32LE(bytes.length - 8, 4)
    bytes.write('WAVEfmt ', 8)
    bytes.writeUInt32LE(16, 16)
    bytes.writeUInt16LE(1, 20)
    bytes.writeUInt16LE(2, 22)
    bytes.writeUInt32LE(rate, 24)
    bytes.writeUInt32LE(rate * 4, 28)
    bytes.writeUInt16LE(4, 32)
    bytes.writeUInt16LE(16, 34)
    bytes.write('data', 36)
    bytes.writeUInt32LE(bytes.length - 44, 40)
    writeFileSync(file, bytes)

    for (const count of [4095, 4096, 4097, 8192, 16384]) {
      const result = rust.decodeAudioFileNativePcm(file, 0, count / rate, rate, 2)
      t.falsy(result.error)
      t.is(result.totalFrames, count)
      t.is(result.actualStartSec, 0)
      t.is(result.pcmData.byteLength, count * 2 * Float32Array.BYTES_PER_ELEMENT)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
