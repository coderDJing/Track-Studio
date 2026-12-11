// Run after the application build, with a supported audio track longer than one minute.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { Worker } = require('node:worker_threads')
const { buildSync } = require('esbuild')
const native = require('../rust_package')
const audioPath = process.argv[2]
if (!audioPath) throw new Error('Pass the path to a test track')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'structure-worker-'))
const adapter = path.join(tmp, 'grid.cjs')
const worker = new Worker(path.resolve('out/main/workers/keyAnalysisWorker.js'))
let id = 0
async function dispatch(filePath, map, trackBpm) {
  const stat = fs.statSync(filePath)
  const jobId = ++id
  const diagnostics = []
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => finish(new Error('Worker timed out')), 120000)
    function finish(error, result) {
      clearTimeout(timeout)
      worker.off('message', onMessage)
      worker.off('error', finish)
      if (error) reject(error)
      else resolve(result)
    }
    function onMessage(msg) {
      if (msg.jobId !== jobId) return
      if (msg.progress) {
        diagnostics.push(msg.progress.stage)
        return
      }
      if (msg.diagnostic) return
      try {
        assert.equal(msg.error, undefined)
        assert.ok(
          !diagnostics.some((stage) => stage === 'waveform-start' || stage === 'decode-start')
        )
        assert.equal(msg.result.structureBeatGridMap.signature, map.signature)
        const identity = (msg.result.songStructure ?? msg.result.structureAttempt).input
        assert.deepEqual(identity, {
          fileSize: stat.size,
          fileMtimeMs: stat.mtimeMs,
          timeBasisOffsetMs: 125,
          beatGridSignature: map.signature,
          trackTempoHundredths: trackBpm === undefined ? null : Math.round(trackBpm * 100)
        })
        finish(null, msg.result)
      } catch (error) {
        finish(error)
      }
    }
    worker.on('message', onMessage)
    worker.once('error', finish)
    worker.postMessage({
      jobId,
      filePath,
      needsStructure: true,
      needsBpm: false,
      needsWaveform: false,
      fileSize: stat.size,
      fileMtimeMs: stat.mtimeMs,
      analysisGridMode: map.clips.length > 1 ? 'dynamic' : 'normal',
      analyzedTimeBasisOffsetMs: 125,
      cachedBeatGridMap: map,
      structureTrackBpm: trackBpm
    })
  })
}
function audioDuration(filePath) {
  const { samples, rate } = native.decodeStructureAudio(filePath)
  return samples.length / (2 * rate)
}
const rssMiB = () => Math.round(process.memoryUsage.rss() / 1024 ** 2)
async function verify() {
  buildSync({
    entryPoints: ['src/shared/songBeatGridMapV2.ts'],
    outfile: adapter,
    bundle: true,
    platform: 'node'
  })
  const { createSongBeatGridMapV2FromClips } = require(adapter)
  const clips = [
    { startSec: 0, anchorSec: 0.125, bpm: 120, downbeatBeatOffset: 0 },
    { startSec: 20.125, anchorSec: 20.125, bpm: 100, downbeatBeatOffset: 0 }
  ]
  const fixed = createSongBeatGridMapV2FromClips(clips.slice(0, 1), 'manual', {
    allowSingleClip: true
  })
  const dynamic = createSongBeatGridMapV2FromClips(clips, 'manual')
  assert.ok(fixed && dynamic)
  const duration = audioDuration(audioPath)
  assert.ok(duration > 60)
  const weighted = Math.round(((20 * 120 + (duration - 20) * 100) / duration) * 100)
  for (const [map, bpm, tempo] of [
    [fixed, undefined, 12000],
    [dynamic, undefined, weighted],
    [dynamic, 105.25, 10525]
  ]) {
    const result = await dispatch(audioPath, map, bpm)
    assert.equal(result.songStructureError, undefined)
    const structure = result.songStructure
    assert.equal(structure.formatVersion, 3)
    assert.equal(structure.algorithmVersion, 33)
    assert.equal(structure.tempoHundredths, tempo)
    assert.equal(structure.durationSec, Number((duration + 0.125).toFixed(3)))
    const runtime = require(adapter).createSongBeatGridRuntimeV2(map, structure.durationSec)
    for (const section of structure.sections) {
      for (const [beat, sec] of [
        [section.startBeat, section.startSec],
        [section.endBeat, section.endSec],
        [section.transitionBeat, section.fillStartSec]
      ]) {
        if (sec === null || beat < 1 || beat > runtime.lines.length) continue
        assert.ok(Math.abs(sec - runtime.lines[beat - 1].sec) < 0.001, 'playback beat projection')
      }
    }
    console.log(
      JSON.stringify({
        clips: map.clips.length,
        tempoHundredths: tempo,
        mood: structure.mood,
        sections: structure.sections.length,
        processRssMiB: rssMiB()
      })
    )
  }
  const file = path.join(tmp, 'short.wav')
  const wav = Buffer.alloc(44 + 4410 * 2)
  wav.write('RIFF')
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(44100, 24)
  wav.writeUInt32LE(88200, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(wav.length - 44, 40)
  fs.writeFileSync(file, wav)
  assert.equal((await dispatch(file, fixed)).structureAttempt.status, 'omitted')
  fs.writeFileSync(file, Buffer.from('damaged'))
  const failed = await dispatch(file, fixed)
  assert.equal(failed.structureAttempt.status, 'failed')
  assert.ok(failed.songStructureError)
  fs.writeFileSync(file, wav)
  assert.equal((await dispatch(file, fixed)).structureAttempt.status, 'omitted')
  console.log('Confirmed short-track omission and recovery after replacing an unreadable file')
}
verify()
  .finally(async () => {
    await worker.terminate()
    console.log(
      JSON.stringify({
        afterWorkerExitRssMiB: rssMiB(),
        peakRssKiB: process.resourceUsage().maxRSS
      })
    )
    fs.rmSync(tmp, { recursive: true, force: true })
  })
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
