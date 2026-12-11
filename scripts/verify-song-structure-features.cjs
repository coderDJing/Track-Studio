// Offline stage differential. The candidate receives only beat times, a track tempo and raw audio.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const esbuild = require('esbuild')
const native = require('../rust_package')
const [archiveArg, ...jobFiles] = process.argv.slice(2)
if (!archiveArg || !jobFiles.length)
  throw new Error('Pass the reference archive and one or more jobs.json files')
const archive = path.resolve(archiveArg)
const files = jobFiles.map((f) => path.resolve(f))
const project = path.resolve(__dirname, '..')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'structure-features-'))

function bundle(root, name) {
  const entry = path.join(root, name + '.ts')
  const dest = path.join(tmp, path.basename(name) + '.cjs')
  esbuild.buildSync({
    entryPoints: [entry],
    outfile: dest,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    bundle: true
  })
  return require(dest)
}

const { readBeats } = require('./song-structure-test-grid.cjs')

function compare(left, right, name, id) {
  assert.equal(left.length, right.length, name + ' extent at ' + id)
  for (let i = 0; i < left.length; i++) {
    if (!Object.is(left[i], right[i]))
      assert.fail(
        name + ' at track ' + id + ' index ' + i + ' (' + left[i] + ' vs ' + right[i] + ')'
      )
  }
}

function run() {
  const { readTrackFeatures } = bundle(
    path.join(project, 'src/shared/songStructureEngine'),
    'trackFeatures'
  )
  const { openingBoundary } = bundle(
    path.join(project, 'src/shared/songStructureEngine'),
    'openingBoundary'
  )
  const { sectionStyle } = bundle(
    path.join(project, 'src/shared/songStructureEngine'),
    'sectionStyle'
  )
  const { bassDynamicRange } = bundle(
    path.join(project, 'src/shared/songStructureEngine'),
    'bassDynamics'
  )
  const { findSectionBoundaries } = bundle(
    path.join(project, 'src/shared/songStructureEngine'),
    'boundaries'
  )
  const dir = path.join(archive, 'engine-ts/src/shared/rekordboxPhraseEngine')
  const opening = bundle(dir, 'pass1StateMachine')
  const writer = bundle(dir, 'pass2WriterAndMasks')
  const color = bundle(dir, 'pass2FeatureAccumulator')
  const style = bundle(dir, 'moodAndModeGate')
  const boundary = bundle(dir, 'boundaryAndArbitration')
  const hits = bundle(path.dirname(dir), 'songStructurePhraseRekordboxGateCChunkedResearch')
  const activity = bundle(path.dirname(dir), 'songStructurePhraseRekordboxGateC')
  const oracle = require(path.join(archive, 'engine-ts/dist/rekordbox-phrase-engine.cjs'))
  process.chdir(archive)
  for (const file of files) {
    let measured = 0,
      omitted = 0
    for (const job of JSON.parse(fs.readFileSync(file, 'utf8'))) {
      const dat = fs.readFileSync(job.pureDatPath),
        ext = fs.readFileSync(job.pureExtPath)
      const beats = readBeats(dat, ext)
      const trackBpm = job.rekordboxContentBpm ?? undefined
      const result = readTrackFeatures(
        { kind: 'beats', beats, trackBpm },
        () => {
          assert.ok(beats.length, 'empty grid decoded ' + job.ordinal)
          return native.decodeStructureAudio(job.audioPath)
        },
        native
      )
      if (result.status === 'omitted') {
        const expected = oracle.analyzeRekordboxPhraseFromAudioClean({
          audioPath: job.audioPath,
          grid: { kind: 'anlz', datBytes: dat, extBytes: ext, rekordboxContentBpm: trackBpm }
        })
        assert.equal(expected.pssiPresent, false, 'omission ' + job.ordinal)
        omitted++
        continue
      }
      const candidate = result.features
      const grid = oracle.parseRekordboxAnlzBeatGrid(dat, ext)
      const adapted = oracle.adaptBeatGridToRekordboxPhraseInput({
        beatGridMap: grid.beatGridMap,
        rekordboxContentBpm: trackBpm
      })
      const pcm = oracle.decodeRekordboxPhraseAudioNative(job.audioPath)
      const signals = opening.buildDecimatedSignalsNative(
        pcm.pcmS16le,
        pcm.totalFrames,
        pcm.analysisSampleRate
      )
      const args = {
        signals,
        bpm: adapted.scalarBpm,
        firstBeatMs: adapted.firstBeatMs,
        firstPosition: adapted.projectedFirstPosition
      }
      const drums = color.buildPass2AttackEnvelopes(signals.mediumSignal, signals.sampleRate)
      const ref = writer.runPass2WriterAndMasks({ ...args, ...drums })
      const refOpening = opening.runPass1StateMachine(args)
      const features = color.buildPass2BoundaryFeatures({
        ...args,
        positionCount: ref.positionCount,
        writtenPositionCount: ref.writtenPositionCount
      })
      assert.equal(candidate.clock.count, ref.positionCount)
      assert.equal(candidate.written, ref.writtenPositionCount)
      assert.equal(
        candidate.mediumLength,
        ref.writerSchedule.consumedMediumCount,
        'committed mid band ' + job.ordinal
      )
      const counts = hits.replayRekordboxGateCChunkedResearch({
        ...args,
        sourceSampleRate: signals.sampleRate,
        adjacentBeatExtent: ref.positionCount,
        a80Source: Array.from(signals.a80Source),
        offset: 1,
        blockSpans: ref.blockSpans
      }).beatCounts
      counts.fill(0, ref.writtenPositionCount)
      compare(
        candidate.percussion,
        activity.replayRekordboxGateCFromCounts(counts.slice(args.firstPosition - 1)),
        'percussion change',
        job.ordinal
      )
      const marker = opening.evaluateP7MarkerX3_0x11f2e00({
        ...args,
        p7Events: refOpening.p7Events,
        firstEnergy: ref.firstEnergy,
        mediumRate: signals.sampleRate / 8,
        positionCount: ref.positionCount,
        finalRebasedPositions: ref.finalRebasedPositions
      })
      const mood = style.evaluateMoodSelector0x11f8f80({
        ...args,
        ...ref,
        x16ProducerFlag: refOpening.x16ProducerFlag,
        x3: marker.x3
      })
      assert.equal(candidate.initialMood, mood.mood, 'initial mood ' + job.ordinal)
      const entrance = openingBoundary(candidate)
      const anchor = boundary.evaluateRoutesAndInitialSeed({
        pass2: ref,
        features,
        firstPosition: args.firstPosition
      })
      assert.equal(entrance.seed, anchor.referenceSeed, 'opening beat ' + job.ordinal)
      assert.equal(entrance.selectedBar, anchor.selectedGroup, 'opening bar ' + job.ordinal)
      const finalStyle = sectionStyle(
        candidate,
        entrance.changes.beats,
        native.structureFusedMultiplyAdd
      )
      const expectedStyle = style.resolveClass2ModeGate0x121e1aa({
        selector: mood,
        extent: ref.positionCount,
        primary: ref.primary,
        peakBeats: anchor.peakPositions,
        baseBeat: args.firstPosition,
        attackMask: ref.da0Mask,
        durationSec: pcm.totalFrames / pcm.analysisSampleRate,
        markerLow500: features.markerLow500,
        high500: features.regularHigh500
      })
      if (expectedStyle.metric !== null)
        assert.equal(
          bassDynamicRange(
            candidate.energy.peaks,
            args.firstPosition,
            native.structureFusedMultiplyAdd
          ),
          expectedStyle.metric,
          'bass dynamic range ' + job.ordinal
        )
      assert.equal(finalStyle.mood, expectedStyle.finalMood, 'resolved mood ' + job.ordinal)
      assert.equal(
        finalStyle.accentDriven,
        expectedStyle.kind === 1,
        'boundary method ' + job.ordinal
      )
      const computed = findSectionBoundaries(candidate, native.structureFusedMultiplyAdd)
      const targets = boundary.evaluateBoundariesAndProducers({
        ...args,
        pass2: ref,
        features,
        routesAndSeed: anchor,
        modeResolution: expectedStyle
      })
      const lanes = [
        ['tonal density', candidate.density, targets.laneD],
        ['anchors', computed.anchors, targets.boundaries],
        ['section candidates', computed.candidates, targets.prunedCandidates],
        ['opening alternatives', entrance.choices, anchor.tailCandidates],
        ['band boundaries', computed.contrast.beats, targets.dd50Beats],
        ['bass breaks', computed.bassBreaks, targets.b1Output],
        ['brilliance changes', computed.brillianceChanges, targets.b970Output],
        ['brilliance profile', computed.brilliance.values, targets.normalizedHigh.values],
        ['tonal changes', computed.tonalChanges, targets.ff40Output],
        ['spectral returns', computed.spectralReturns, targets.producer40270Groups],
        ['bass transitions', entrance.changes.beats, anchor.peakPositions],
        ['opening cues', entrance.cues, anchor.routes],
        ['bass power', candidate.energy.lowPower, ref.firstEnergy],
        ['mid power', candidate.energy.midPower, ref.secondEnergy],
        ['beat peaks', candidate.energy.peaks, ref.primary.coarse],
        ['quarter peaks', candidate.energy.quarterPeaks, ref.primary.fine.values],
        ['window widths', candidate.energy.durations, ref.primary.fine.counts],
        ['kick', candidate.masks.kick, ref.d80Mask],
        ['snare', candidate.masks.snare, ref.da0Mask],
        ['spectral peaks', candidate.spectra.peaks, ref.spectral.selectedPeakDbByBeat],
        ['spectral energy', candidate.spectra.levels, ref.spectral.broadEnergyDbByBeat],
        [
          'relative spectral peaks',
          candidate.spectra.relativePeaks,
          ref.spectral.normalizedSelectedPeakByBeat
        ],
        ['spectral beats', candidate.spectra.ordinals, ref.spectral.beatOrdinals],
        ['low-band energy', candidate.timbre.bassStrength, features.f80Low150],
        ['bass level', candidate.timbre.bassLevel, features.markerLow500],
        ['presence', candidate.timbre.presenceLevel, features.regularHigh500],
        ['presence on timeline', candidate.timbre.timedPresence, features.beatBinHigh500],
        ['mid-band envelope', candidate.timbre.midPeaks, features.f00BandPeaks],
        ['mid-band amplitude', candidate.timbre.amplitude, features.mediumPeaks],
        ['brilliance', candidate.timbre.brilliance, features.octants5000To7000]
      ]
      for (const [name, a, b] of lanes) compare(a, b, name, job.ordinal)
      measured++
    }
    console.log(JSON.stringify({ file, measured, omitted }))
  }
}
const cwd = process.cwd()
try {
  run()
} finally {
  process.chdir(cwd)
  fs.rmSync(tmp, { recursive: true, force: true })
}
