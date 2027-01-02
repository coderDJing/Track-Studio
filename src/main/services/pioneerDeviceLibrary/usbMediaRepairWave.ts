import { createHash } from 'node:crypto'
import { open } from 'node:fs/promises'
import type { UsbWaveforms } from 'rust_package'
import { parseUsbAnlz } from './usbAnlzContainer'

const sections = {
  DAT: ['pwav', 'pwv2'],
  EXT: ['pwv3', 'pwv4', 'pwv5'],
  '2EX': ['pwv6', 'pwv7', 'pwvc']
} as const
const fields = [...sections.DAT, ...sections.EXT, ...sections['2EX']]
const headers = { pwav: 20, pwv2: 20, pwv3: 24, pwv4: 24, pwv5: 24, pwv6: 20, pwv7: 24, pwvc: 14 }
const widths = { pwv3: 1, pwv4: 6, pwv5: 2, pwv6: 3, pwv7: 3 }
type Wave = (typeof fields)[number]
type Waves = Partial<Record<Wave, Uint8Array>>
export type WaveCheckJob = { kind: 'check-waves'; source: string; points: number }
export type WaveCheckResult = { fingerprint: string | null }

// Hash length-delimited bodies, never the unrelated grid, phrase, cue or seek data.
function digest(waves: Waves) {
  const sum = createHash('sha256')
  for (const field of fields) {
    const value = waves[field]
    if (!value?.length) return null
    sum.update(field + ':' + value.length + ':').update(value)
  }
  return sum.digest('hex')
}

export function measuredFingerprint(waves: UsbWaveforms, songPoints = waves.pwv3.length) {
  // No identity claim for silence or an unchanging detail waveform.
  if (!waves.pwv3.subarray(0, songPoints).some((v) => v !== waves.pwv3[0])) return null
  return digest(waves)
}

// Some existing FLAC analyses contain exactly one final silent STREAMINFO
// block. Select that shape only from independently recorded PWV3 length and
// validated metadata. This is verification-only, never a change to export PCM.
export async function repairWaveInput(job: WaveCheckJob, samples: Int16Array, rate: number) {
  const frames = samples.length / 2
  const count = (n: number) => Math.ceil((n - 1) / Math.floor(rate / 150))
  const songPoints = count(frames)
  const original = { samples, songPoints }
  if (
    !/\.flac$/i.test(job.source) ||
    job.points <= songPoints ||
    ![44100, 48000].includes(rate) ||
    !Number.isInteger(frames)
  )
    return original
  const file = await open(job.source, 'r')
  const header = Buffer.alloc(42)
  try {
    if ((await file.read(header, 0, header.length, 0)).bytesRead !== header.length) return original
  } finally {
    await file.close()
  }
  const block = header.readUInt16BE(8)
  if (
    header.toString('latin1', 0, 4) !== 'fLaC' ||
    (header[4] & 0x7f) !== 0 ||
    header.readUIntBE(5, 3) !== 34 ||
    block < 16 ||
    block !== header.readUInt16BE(10) ||
    header.readUIntBE(18, 3) >>> 4 !== rate ||
    ((header[20] >> 1) & 7) > 1 ||
    header.readUIntBE(21, 5) % 2 ** 36 !== frames ||
    count(frames + block) !== job.points
  )
    return original
  const padded = new Int16Array(samples.length + block * 2)
  padded.set(samples)
  return { samples: padded, songPoints }
}

export function recordedFingerprint(target: string, family: Record<keyof typeof sections, Buffer>) {
  const waves: Waves = {}
  // A byte-for-byte path comparison includes intentional spaces in the filename.
  const owner = Buffer.from('/' + target + '\0', 'utf16le').swap16()
  for (const extension of Object.keys(sections) as (keyof typeof sections)[]) {
    const allowed: readonly Wave[] = sections[extension]
    const tags = parseUsbAnlz(family[extension]).sections
    const paths = tags.filter((s) => s.kind === 'PPTH')
    if (paths.length !== 1) return null
    const ppth = paths[0].bytes
    if (
      ppth.readUInt32BE(4) !== 16 ||
      ppth.readUInt32BE(12) !== owner.length ||
      !ppth.subarray(16).equals(owner)
    )
      return null
    for (const { kind, bytes } of tags) {
      if (!kind.startsWith('PW')) continue
      const field = fields.find((f) => f.toUpperCase() === kind)
      if (!field || !allowed.includes(field) || waves[field]) return null
      const start = bytes.readUInt32BE(4)
      if (start !== headers[field]) return null
      if (field === 'pwav' || field === 'pwv2') {
        if (bytes.readUInt32BE(12) !== bytes.length - start) return null
      } else if (field !== 'pwvc') {
        const width = widths[field]
        if (
          bytes.readUInt32BE(12) !== width ||
          bytes.readUInt32BE(16) * width !== bytes.length - start
        )
          return null
      }
      waves[field] = bytes.subarray(start)
    }
  }
  const fingerprint = digest(waves)
  return fingerprint && waves.pwv3 ? { fingerprint, points: waves.pwv3.length } : null
}
