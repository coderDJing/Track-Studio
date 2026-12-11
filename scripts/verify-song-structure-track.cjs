// Executed by the offline equivalence gate in a fresh process for each audio asset.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { readBeats } = require('./song-structure-test-grid.cjs')
const native = require('../rust_package')
const [archive, engineBundle, usbBundle] = process.argv.slice(2)
const { analyzeStructure } = require(engineBundle)
const usb = require(usbBundle)
process.chdir(archive)
const oracle = require(path.join(archive, 'engine-ts/dist/rekordbox-phrase-engine.cjs'))

function compare(job, signed) {
  const id = job.ordinal
  const dat = fs.readFileSync(job.pureDatPath),
    ext = fs.readFileSync(job.pureExtPath)
  const beats = readBeats(dat, ext),
    trackBpm = job.rekordboxContentBpm ?? undefined
  const candidate = analyzeStructure(
    { kind: 'beats', beats, trackBpm },
    () => {
      assert.ok(beats.length, 'unexpected decode of empty grid')
      return native.decodeStructureAudio(job.audioPath)
    },
    native
  )
  const expected = oracle.analyzeRekordboxPhraseFromAudioClean({
    audioPath: job.audioPath,
    grid: { kind: 'anlz', datBytes: dat, extBytes: ext, rekordboxContentBpm: trackBpm }
  })
  const frozen = JSON.parse(fs.readFileSync(job.candidateOutPath, 'utf8'))
  assert.equal(frozen.ordinal, id)
  assert.ok(signed?.matched)
  const present = candidate.status === 'present'
  const measured = present ? candidate.structure : null
  const doc = measured ? usb.createUsbPhraseDocument(measured) : null
  const words = doc?.rows ?? []
  const result = {
    ordinal: id,
    mood: measured?.mood ?? null,
    endBeat: measured?.endBeat ?? 0,
    words,
    fills: 0
  }
  for (const ref of [expected, signed, frozen]) {
    assert.equal(present, ref.pssiPresent, 'presence')
    assert.equal(measured?.mood ?? 'none-no-pssi', ref.mood, 'mood')
    assert.equal(measured?.endBeat ?? 0, ref.endBeat, 'ending beat')
    assert.equal(words.length, ref.recordCount, 'record count')
  }
  for (const ref of [expected, frozen]) {
    assert.equal(words.length, ref.recordWords.length)
    words.forEach((row, i) => assert.deepEqual(row, ref.recordWords[i], 'record ' + (i + 1)))
  }
  if (!present) {
    assert.equal(usb.readUsbPhrase(ext), null, 'absent phrase tag')
    assert.deepEqual(usb.writeUsbPhrase(ext, null), ext, 'omitted track round trip')
    return result
  }
  measured.sections.forEach((s, i) => {
    if (s.fill) result.fills++
    const r = expected.pssiDocument.phrases[i]
    assert.deepEqual(
      [
        s.startBeat,
        s.endBeat,
        s.kind,
        s.variant,
        s.label,
        s.fill,
        (s.fill && s.transitionBeat) || null
      ],
      [r.beat, r.endBeat, r.frkbKind, r.variant, r.label, r.fill, r.fillBeat],
      'section ' + (i + 1)
    )
  })
  for (const masked of [false, true]) {
    const bytes = usb.encodeUsbPhraseTag({ ...doc, masked })
    const ref = masked ? expected.pssiMaskedBytes : expected.pssiUnmaskedBytes
    assert.deepEqual(bytes, Buffer.from(ref), 'encoded bytes')
    if (masked && frozen.pssiMaskedHex) assert.equal(bytes.toString('hex'), frozen.pssiMaskedHex)
    assert.deepEqual(usb.encodeUsbPhraseTag(usb.decodeUsbPhraseTag(bytes)), bytes, 'tag round trip')
  }
  const extended = usb.writeUsbPhrase(ext, doc)
  assert.deepEqual(usb.readUsbPhrase(extended).rows, words)
  assert.deepEqual(usb.writeUsbPhrase(extended, null), ext, 'non-phrase bytes')
  return result
}

const { job, signed } = JSON.parse(fs.readFileSync(0, 'utf8'))
const result = compare(job, signed)
process.stdout.write(JSON.stringify({ ...result, peakRssKiB: process.resourceUsage().maxRSS }))
