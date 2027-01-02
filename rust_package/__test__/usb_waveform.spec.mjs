import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'ava'
import rustPackage from '../index.js'

// Run from rust_package with yarn test __test__/usb_waveform.spec.mjs.
// Independent PCM reference vectors include a final frame on a 150 Hz boundary.
const expected = new Map([
  [44100, '353e1001c703d754ea806130505dad79726655ec03ee2cd6a501f96fd29e3889'],
  [48000, '1145b73844b66e565c84f5ae8eba368d0816e95ca021af8ffa06a77ff91e87fe']
])

for (const [rate, digest] of expected) {
  test('USB waveform payloads at ' + rate + ' Hz', (t) => {
    const pcm = new Int16Array(2 * (3 * rate + 1))
    for (let i = 0; i < pcm.length; i++) pcm[i] = ((i * 134777 + 777) % 65536) - 32768
    const result = rustPackage.computeUsbWaveforms(pcm, rate)
    t.is(result.pwv3.length, 450)
    t.is(result.pwv5.length, 902)
    t.is(result.pwv7.length, 1353)
    const tags = Object.keys(result).sort()
    t.deepEqual(tags, ['pwav', 'pwv2', 'pwv3', 'pwv4', 'pwv5', 'pwv6', 'pwv7', 'pwvc'])
    const bytes = Buffer.concat(tags.map((name) => result[name]))
    t.is(createHash('sha256').update(bytes).digest('hex'), digest)
  })
}

test('reject an incomplete stereo frame and unsupported rates', (t) => {
  t.throws(() => rustPackage.computeUsbWaveforms(new Int16Array(4097), 44100))
  t.throws(() => rustPackage.computeUsbWaveforms(new Int16Array(4096), 22050))
})

test('ignore false MPEG headers past a verified ID3v1 boundary, keeping a genuine next stream', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'usb-mpeg-clock-'))
  t.teardown(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'synthetic.mp3')
  const frame = (word) => {
    const bytes = Buffer.alloc(960)
    bytes.writeUInt32BE(word)
    return bytes
  }
  const info = frame(0xfffbe400)
  info.write('Info', 36)
  info.writeUInt32BE(3, 40)
  info.writeUInt32BE(5, 44)
  info.writeUInt32BE(6 * 960, 48)
  const packet = frame(0xfffbe444)
  const body = Buffer.concat([info, ...Array(5).fill(packet)])
  const tag = Buffer.alloc(128)
  tag.write('TAG')
  const decode = (...parts) => {
    writeFileSync(file, Buffer.concat([body, ...parts]))
    return rustPackage.decodeStructureAudio(file).sourceFrames
  }
  const baseline = decode()
  t.is(baseline, 5 * 1152)
  t.is(decode(tag), baseline)
  const falsePacket = Buffer.alloc(960, 0xff)
  falsePacket.writeUInt32BE(0xfffbe444)
  t.is(decode(tag, Buffer.alloc(121), falsePacket, Buffer.alloc(56), packet), baseline + 2 * 1152)
  t.is(decode(tag, packet, packet, packet, packet), baseline + 4 * 1152)
})
