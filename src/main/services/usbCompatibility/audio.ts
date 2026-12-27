import { parseFile, type IFormat } from 'music-metadata'
import path from 'node:path'
import { lstat } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { resolveBundledFfprobePath } from '../audioTimeBasisOffset'
import type { AudioFacts } from '../../../shared/usbCompatibilityRules'
import type { CompatibilityAudio } from '../../../shared/usbCompatibility'
import { assertUsbFileContainment, resolveUsbFile } from '../pioneerDeviceLibrary/usbWriteFiles'
import type { AudioCache } from './cache'

function encoding(format: IFormat) {
  const c = (format.container ?? '').toLowerCase()
  const codec = (format.codec ?? '').toLowerCase()
  if (c === 'wave' || c === 'wav' || c === 'riff')
    return {
      container: 'wav',
      codec: codec === 'pcm' ? 'pcm' : codec.includes('float') ? 'float' : 'unknown'
    }
  if (c === 'aiff' || c === 'aiff-c')
    return {
      container: 'aiff',
      codec: c === 'aiff' || /^(pcm|none|not compressed)$/.test(codec) ? 'pcm' : 'unknown'
    }
  if (c === 'flac') return { container: 'flac', codec: 'flac' }
  if (/layer\s*(3|iii)\b/i.test(codec)) return { container: 'mp3', codec: 'mp3' }
  if (/alac|apple lossless/.test(codec)) return { container: 'mp4', codec: 'alac' }
  if (codec.includes('aac') || c.startsWith('adts'))
    return { container: c.startsWith('adts') ? 'adts' : 'mp4', codec: 'aac' }
  return { container: c || 'unknown', codec: 'unknown' }
}

// ID3 padding can look like ADTS sync words to a frame parser. When the header
// and extension disagree, ask a demuxer to establish the stream independently.
export function needsDemux(f: AudioFacts) {
  if (f.codec === 'aac' || f.codec === 'unknown') return true
  if (f.container === 'aiff') return !['aif', 'aiff'].includes(f.extension)
  if (f.container === 'mp4') return !['mp4', 'm4a'].includes(f.extension)
  return f.container !== f.extension
}
async function demux(file: string, signal: AbortSignal): Promise<AudioFacts> {
  const { stdout } = await promisify(execFile)(
    resolveBundledFfprobePath(),
    [
      '-v',
      'error',
      '-protocol_whitelist',
      'file',
      '-format_whitelist',
      'mp3,mov,flac,wav,aiff,aac,ogg,asf',
      '-select_streams',
      'a:0',
      '-show_entries',
      'stream=codec_name,profile,sample_rate,channels,bit_rate,bits_per_sample,bits_per_raw_sample:format=format_name',
      '-of',
      'json',
      file
    ],
    { windowsHide: true, timeout: 15000, maxBuffer: 65536, signal }
  )
  const result: { streams?: Record<string, unknown>[]; format?: { format_name: string } } =
    JSON.parse(stdout)
  const stream = result.streams?.[0]
  if (!stream) throw Error('Audio stream missing')
  const format = result.format?.format_name.split(',')[0] ?? 'unknown'
  const name = String(stream.codec_name)
  const codec = name.startsWith('pcm_f') ? 'float' : /^pcm_[su]\d/.test(name) ? 'pcm' : name
  return {
    codec,
    container: format === 'mov' ? 'mp4' : format === 'aac' ? 'adts' : format,
    extension: path.extname(file).slice(1).toLowerCase(),
    sampleRate: Number(stream.sample_rate) || undefined,
    channels: Number(stream.channels) || undefined,
    bitrate: Math.round(Number(stream.bit_rate) / 1000) || undefined,
    bitDepth: Number(stream.bits_per_raw_sample) || Number(stream.bits_per_sample) || undefined,
    aacProfile: name === 'aac' ? String(stream.profile ?? '') : undefined
  }
}

export function audioFacts(format: IFormat, file: string): AudioFacts {
  const positive = (n?: number) => (n && Number.isFinite(n) && n > 0 ? n : undefined)
  return {
    ...encoding(format),
    extension: path.extname(file).slice(1).toLowerCase(),
    channels: positive(format.numberOfChannels),
    aacProfile: format.codec?.toLowerCase().includes('aac') ? format.codecProfile : undefined,
    sampleRate: positive(format.sampleRate),
    bitDepth: positive(format.bitsPerSample),
    bitrate: positive(format.bitrate) ? Math.round(format.bitrate! / 1000) : undefined,
    lossless: format.lossless
  }
}

export async function fileRevision(file: string) {
  const st = await lstat(file, { bigint: true })
  if (!st.isFile() || st.size === 0n) throw new Error('Not a readable audio file')
  return [st.dev, st.ino, st.birthtimeNs, st.size, st.mtimeNs, st.ctimeNs].join(':')
}

export async function inspectAudio(
  root: string,
  relative: string,
  cache: AudioCache | undefined,
  force: boolean,
  signal: AbortSignal
): Promise<{ audio: CompatibilityAudio; cached: boolean; revision?: string }> {
  try {
    const file = resolveUsbFile(root, relative)
    await assertUsbFileContainment(root, file)
    const revision = await fileRevision(file)
    signal.throwIfAborted()
    const hit = !force && cache?.read(relative, revision)
    if (hit) return { audio: { facts: hit }, cached: true, revision }
    // Random-access parsers seek over sample data and embedded art. No decoding or
    // duration scan. Never infer codec/bit depth from the catalog or filename.
    const header = await parseFile(file, {
      skipCovers: true,
      duration: false,
      skipPostHeaders: true
    })
      .then(({ format }) => audioFacts(format, file))
      .catch(() => undefined)
    signal.throwIfAborted()
    const facts = header && !needsDemux(header) ? header : await demux(file, signal)
    signal.throwIfAborted()
    if (revision !== (await fileRevision(file)))
      return { audio: { issue: 'changed' }, cached: false }
    if (facts.codec !== 'unknown' && facts.sampleRate && facts.channels)
      cache?.write(relative, revision, facts)
    return { audio: { facts }, cached: false, revision }
  } catch (err) {
    signal.throwIfAborted()
    return {
      audio: { issue: (err as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unreadable' },
      cached: false
    }
  }
}
