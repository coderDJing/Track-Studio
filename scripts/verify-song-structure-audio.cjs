const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const [archive, jobsFile, ...extensions] = process.argv.slice(2)
if (!archive || !jobsFile)
  throw new Error('Pass the reference archive, jobs.json and optional file extensions')
const reference = require(path.resolve(archive, 'rust_package'))
const gridReader = require(path.resolve(archive, 'engine-ts/dist/rekordbox-phrase-engine.cjs'))
const engine = require('../rust_package')
const jobs = JSON.parse(fs.readFileSync(jobsFile, 'utf8'))

function compareDecoded(job) {
  const expected = reference.decodeRekordboxPhraseAudio(job.audioPath)
  const actual = engine.decodeStructureAudio(job.audioPath)
  for (const [value, old] of [
    [actual.rate, expected.analysisSampleRate],
    [actual.sourceRate, expected.sourceSampleRate],
    [actual.channels, expected.sourceChannels],
    [actual.bits, expected.bitsPerSample],
    [actual.sourceFrames, expected.sourceFrames],
    [actual.samples.length, expected.pcmS16le.length]
  ])
    assert.equal(value, old, `PCM format or frame count at ${job.ordinal}`)
  const view = (s) => Buffer.from(s.buffer, s.byteOffset, s.byteLength)
  if (view(actual.samples).equals(view(expected.pcmS16le))) return
  const index = actual.samples.findIndex((sample, i) => sample !== expected.pcmS16le[i])
  assert.fail(
    `Track ${job.ordinal} at PCM sample ${index}: ${actual.samples[index]} vs ${expected.pcmS16le[index]}`
  )
}

let matched = 0
let zeroBeats = 0
for (const job of jobs) {
  const extension = path.extname(job.audioPath).toLowerCase().slice(1)
  if (extensions.length && !extensions.includes(extension)) continue
  const grid = gridReader.parseRekordboxAnlzBeatGrid(
    fs.readFileSync(job.pureDatPath),
    fs.readFileSync(job.pureExtPath)
  )
  assert.ok(grid, `Invalid grid at ${job.ordinal}`)
  if (!grid.recordCount) {
    zeroBeats++
    continue
  }
  compareDecoded(job)
  matched++
}
assert.ok(matched, 'No matching decodable inputs')
console.log(JSON.stringify({ matched, zeroBeats, extensions }))
