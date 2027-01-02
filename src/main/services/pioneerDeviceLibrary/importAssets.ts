import { lstat, mkdtemp, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import { parseFile, type IPicture } from 'music-metadata'
import { normalizeCamelotKey } from '../../../shared/keyDisplay'
import { resolveCueSourceTimes } from '../../../shared/songCueTimeBasis'
import { resolveMainWorkerPath } from '../../workerPath'
import { audioFacts } from '../usbCompatibility/audio'
import { validateUsbCues } from './usbAnlzWrite'
import { encodeUsbArtwork } from './usbCleanupArtworkImage'
import type { ImportAssetJob, ImportAssetResult, UsbImportCues } from './importAssets/types'
import type { WaveCheckJob, WaveCheckResult } from './usbMediaRepairWave'
export { usbImportAnlzBucket } from './importAssets/container'

const text = (value?: string) =>
  (value ?? '')
    .replaceAll('\0', '')
    .trim()
    .slice(0, 256)
    .replace(/[\ud800-\udbff]$/, '')

function choosePicture(pictures?: IPicture[]) {
  const front = pictures?.find((p) =>
    /^(?:front|cover|cover(?: art)? \(front\))$/i.test(p.type ?? '')
  )
  const other = pictures?.find((p) => !p.type || /^other$/i.test(p.type))
  return (front ?? other)?.data
}

async function readSource(source: string) {
  const extension = path.extname(source).toLowerCase()
  const fileType = new Map([
    ['.mp3', 1],
    ['.wav', 11],
    ['.flac', 5]
  ]).get(extension)
  if (!fileType) throw new Error('U 盘导入目前支持 MP3、WAV 和 FLAC')
  const file = await lstat(source)
  if (!file.isFile() || !file.size || file.size > 0xffffffff)
    throw new Error('音频文件为空或超过设备支持的大小')
  const { common, format } = await parseFile(source, {
    duration: true,
    maxMemoryAllocation: 17 * 1024 * 1024
  })
  const audio = audioFacts(format, source)
  const { duration, sampleRate } = format
  if (
    !duration ||
    !Number.isFinite(duration) ||
    duration < 1 ||
    duration > 3600 ||
    !sampleRate ||
    ![1, 2].includes(audio.channels ?? 0) ||
    audio.container !== audio.extension
  )
    throw new Error('音频格式或时长不支持，请使用一秒到一小时的单声道或立体声音频')
  const picture = choosePicture(common.picture)
  const metadata = {
    title: text(common.title) || text(path.parse(source).name),
    artist: text(common.artists?.join('/') || common.artist),
    album: text(common.album),
    ...(common.albumartist ? { albumArtist: text(common.albumartist) } : {}),
    label: text(common.label?.[0]),
    genre: text(common.genre?.join('/')),
    key: normalizeCamelotKey(common.key ?? ''),
    trackNo: common.track.no || 0,
    discNo: common.disk.no || 0,
    releaseYear: common.year || 0,
    djComment: text(common.comment?.[0]?.text),
    fileType,
    fileSize: file.size,
    length: Math.floor(duration),
    bitDepth: format.bitsPerSample || 16,
    samplingRate: sampleRate,
    bitrate: fileType === 5 ? 0 : Math.floor((format.bitrate ?? 0) / 1000),
    hasArtwork: Boolean(picture?.length),
    bpm: common.bpm && common.bpm > 0 && common.bpm <= 655.35 ? Math.round(common.bpm * 100) : 0,
    audio
  }
  return { metadata, picture }
}

export async function readUsbImportMetadata(source: string) {
  return (await readSource(source)).metadata
}
export type UsbImportMetadata = Awaited<ReturnType<typeof readUsbImportMetadata>>

// Preview, independent Banks and ANLZ all need the same source times. A local
// cue may exist before a grid has been saved, including on gapless MP3s.
async function readImportTiming(source: string) {
  const [
    { loadSharedSongHotCueDefinition },
    { loadSharedSongMemoryCueDefinition },
    { loadSharedSongGridDefinition }
  ] = await Promise.all([
    import('../sharedSongHotCues'),
    import('../sharedSongMemoryCues'),
    import('../sharedSongGrid')
  ])
  const [hot, memory, grid] = await Promise.all([
    loadSharedSongHotCueDefinition(source),
    loadSharedSongMemoryCueDefinition(source),
    loadSharedSongGridDefinition(source)
  ])
  let offset = grid?.timeBasisOffsetMs
  if (offset === undefined && (grid || hot?.hotCues.length || memory?.memoryCues.length)) {
    const { resolveAudioTimeBasisOffsetMsForFile } = await import('../audioTimeBasisOffset')
    offset = await resolveAudioTimeBasisOffsetMsForFile(source, await lstat(source))
  }
  const toSource = <T extends Parameters<typeof resolveCueSourceTimes>[0]>(cue: T) => ({
    ...cue,
    ...resolveCueSourceTimes(cue, offset)
  })
  const hotCues = (hot?.hotCues ?? []).map(toSource)
  const memoryCues = (memory?.memoryCues ?? []).map(toSource)
  validateUsbCues(hotCues, memoryCues)
  return { grid: grid && { ...grid, timeBasisOffsetMs: offset }, cues: { hotCues, memoryCues } }
}

export async function readUsbImportCues(source: string): Promise<UsbImportCues> {
  return (await readImportTiming(source)).cues
}

// A worker owns one decoded song at a time. Keep the beat analysis process warm for a batch.
let current: Worker | undefined
let idle: NodeJS.Timeout | undefined
let queue = Promise.resolve()

function acquireWorker() {
  clearTimeout(idle)
  if (current) {
    current.ref()
    return current
  }
  const worker = new Worker(resolveMainWorkerPath(__dirname, 'usbImportWorker.js'))
  const release = () => {
    if (current !== worker) return
    clearTimeout(idle)
    current = undefined
  }
  // An idle Beat This! process can also exit or fail between two imports.
  worker.once('error', release)
  worker.once('exit', release)
  current = worker
  return worker
}

function runWorker(input: ImportAssetJob): Promise<ImportAssetResult>
function runWorker(input: WaveCheckJob): Promise<WaveCheckResult>
function runWorker(input: ImportAssetJob | WaveCheckJob) {
  const task = queue.then(
    () =>
      new Promise<ImportAssetResult | WaveCheckResult>((resolve, reject) => {
        const worker = acquireWorker()
        const reset = () => {
          if (current === worker) current = undefined
        }
        const finish = () => {
          worker.off('message', received)
          worker.off('error', failed)
          worker.off('exit', exited)
        }
        const failed = (error: Error) => {
          finish()
          reset()
          void worker.terminate()
          reject(error)
        }
        const exited = () => failed(new Error('U 盘分析进程提前退出'))
        const received = (result: ImportAssetResult | WaveCheckResult | { error: string }) => {
          finish()
          worker.unref()
          if ('error' in result) reject(new Error(result.error))
          else if ('kind' in input !== 'fingerprint' in result)
            reject(new Error('U 盘分析结果类型不符'))
          else resolve(result)
          idle = setTimeout(() => {
            reset()
            worker.postMessage(null)
          }, 15000)
          idle.unref()
        }
        worker.once('error', failed)
        worker.once('exit', exited)
        worker.once('message', received)
        try {
          worker.postMessage(input)
        } catch (error) {
          failed(error instanceof Error ? error : new Error(String(error)))
        }
      })
  )
  queue = task.then(
    () => undefined,
    () => undefined
  )
  return task
}

export async function measureUsbRepairAudio(source: string, points: number) {
  return (await runWorker({ kind: 'check-waves', source, points })).fingerprint
}

export async function stageUsbImportAssets(source: string, audioPath: string, stage: string) {
  const [{ metadata, picture }, { cues, grid }] = await Promise.all([
    readSource(source),
    readImportTiming(source)
  ])
  const folder = await mkdtemp(path.join(stage, 'anlz-'))
  const files = await runWorker({ source, audioPath, folder, ...cues, grid, key: metadata.key })
  const artwork = picture?.length
    ? { small: path.join(folder, 's.jpg'), medium: path.join(folder, 'm.jpg') }
    : undefined
  if (artwork && picture) {
    const images = await encodeUsbArtwork(Buffer.from(picture))
    await writeFile(artwork.small, images.small, { flag: 'wx' })
    await writeFile(artwork.medium, images.medium, { flag: 'wx' })
  }
  return { ...files, metadata: { ...metadata, bpm: files.bpm, key: files.key }, artwork, ...cues }
}
