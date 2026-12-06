import { createHash, randomUUID } from 'node:crypto'
import { rename, mkdir, unlink, writeFile, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import store from '../store'

import { resolveBundledFfmpegPath } from '../ffmpeg'
import { runProcess } from './mixtapeStemSeparationShared'

import { renderStoredBackingSwap } from './mashupBackingSwap'
import type { BackingSwap } from '../../shared/mixtapeBackingSwap'

async function joinSourceParts(parts: string[]) {
  if (!store.databaseDir || !Array.isArray(parts) || parts.length < 2)
    throw Error('MIXTAPE_INVALID_PCM')
  const dir = join(store.databaseDir, 'mixtape-assets')
  const names = parts.map((file) => {
    if (
      typeof file !== 'string' ||
      dirname(file) !== dir ||
      !/^source-[0-9a-f]{64}\.wav$/.test(basename(file))
    )
      throw Error('MIXTAPE_INVALID_PCM')
    return basename(file)
  })
  const digest = createHash('sha256').update(JSON.stringify(names)).digest('hex')
  const target = join(dir, 'source-' + digest + '.wav')
  try {
    if ((await stat(target)).isFile()) return target
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
  }
  const token = randomUUID()
  const manifest = join(dir, token + '.ffconcat'),
    temp = join(dir, token + '.wav')
  try {
    await writeFile(manifest, names.map((n) => 'file ' + n).join('\n') + '\n', { flag: 'wx' })
    await runProcess(resolveBundledFfmpegPath(), [
      '-v',
      'error',
      '-protocol_whitelist',
      'file',
      '-f',
      'concat',
      '-safe',
      '1',
      '-i',
      manifest,
      '-map',
      '0:a:0',
      '-c:a',
      'copy',
      '-rf64',
      'auto',
      temp
    ])
    await rename(temp, target)
    return target
  } finally {
    await Promise.all([manifest, temp].map((file) => unlink(file).catch(() => {})))
  }
}

// Content-addressed assets survive reopen and undo/redo. Publish complete files atomically.
export async function storeMashupPart(
  input:
    | {
        channels: Float32Array[]
        rate: number
        role: 'vocal' | 'instrumental' | 'lead' | 'source'
      }
    | { role: 'source'; parts: string[] }
    | { role: 'instrumental'; backingSwap: BackingSwap }
) {
  if ('backingSwap' in input) return renderStoredBackingSwap(input.backingSwap)
  if ('parts' in input) {
    if (input.role !== 'source') throw Error('MIXTAPE_INVALID_PCM')
    return joinSourceParts(input.parts)
  }
  const { channels, rate, role } = input
  if (
    !store.databaseDir ||
    !Array.isArray(channels) ||
    channels.length !== 2 ||
    !Number.isInteger(rate) ||
    rate < 8000 ||
    rate > 192000 ||
    !['vocal', 'instrumental', 'lead', 'source'].includes(role) ||
    !channels.every((ch) => ch instanceof Float32Array && ch.length === channels[0].length) ||
    !channels[0].length ||
    channels[0].length > rate * (role === 'source' ? 360 : 180)
  )
    throw Error('MIXTAPE_INVALID_PCM')
  const bytes = channels[0].length * 8
  const wav = Buffer.alloc(44 + bytes)
  wav.write('RIFF')
  wav.writeUInt32LE(bytes + 36, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(3, 20)
  wav.writeUInt16LE(2, 22)
  wav.writeUInt32LE(rate, 24)
  wav.writeUInt32LE(rate * 8, 28)
  wav.writeUInt16LE(8, 32)
  wav.writeUInt16LE(32, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(bytes, 40)
  for (let i = 0; i < channels[0].length; i++) {
    wav.writeFloatLE(channels[0][i], 44 + i * 8)
    wav.writeFloatLE(channels[1][i], 48 + i * 8)
  }
  const dir = join(store.databaseDir, 'mixtape-assets')
  await mkdir(dir, { recursive: true })
  const target = join(dir, role + '-' + createHash('sha256').update(wav).digest('hex') + '.wav')
  const temp = join(dir, randomUUID() + '.tmp')
  try {
    await writeFile(temp, wav, { flag: 'wx' })
    await rename(temp, target)
    return target
  } finally {
    await unlink(temp).catch(() => {})
  }
}
