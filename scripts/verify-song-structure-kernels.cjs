const assert = require('node:assert/strict')
const path = require('node:path')
const native = require('../rust_package')

const archive = process.argv[2]
if (!archive) throw new Error('Pass the path to the reference engine archive')
const reference = require(path.resolve(archive, 'rust_package'))

function identical(actual, expected, operation) {
  assert.equal(actual.constructor, expected.constructor, operation)
  assert.equal(actual.length, expected.length, operation)
  const bytes = (input) => Buffer.from(input.buffer, input.byteOffset, input.byteLength)
  if (bytes(actual).equals(bytes(expected))) return
  const start = bytes(actual).findIndex((value, i) => value !== bytes(expected)[i])
  const sample = Math.floor(start / actual.BYTES_PER_ELEMENT)
  assert.fail(`${operation}, sample ${sample}: ${actual[sample]} versus ${expected[sample]}`)
}

const interleaved = Float32Array.from(
  { length: 9182 },
  (_, i) => Math.cos(i * 0.0321) * 0.65 + Math.sin(i * 1.27) * 0.41
)
for (const rate of [
  8000, 16000, 22050, 24000, 32000, 44100, 48000, 88200, 96000, 176400, 192000, 37850
]) {
  for (const frames of [0, 1, 255, 256, interleaved.length / 2]) {
    const input = interleaved.subarray(0, 2 * frames)
    const old = reference.rekordboxPhraseResampleStereoF32ToS16(input, rate)
    identical(
      native.structureResample(input, rate),
      old.pcmS16le,
      `resample ${rate}Hz, ${frames} frames`
    )
  }
}

const next = 1 + Number.EPSILON
assert.equal(native.structureFusedMultiplyAdd(next, next, -(1 + 2 * Number.EPSILON)), 2 ** -104)
const pcm = Int16Array.from(interleaved, (x) => Math.trunc(32767 * x))
const mono = native.structureMix(pcm)
identical(mono, reference.rekordboxPhraseMixStereoS16Bulk(pcm), 'stereo mix')

const section = [0.28, 0.14, 0.07, -0.35, 0.27]
const state = Float64Array.from(
  Array(4)
    .fill([...section, 0, 0])
    .flat()
)
const decimated = native.structureDecimate(mono, state, 8)
const referenceDecimation = reference.rekordboxPhraseDecimateFourSection(mono, state, 8)
identical(decimated.signal, referenceDecimation.output, 'decimated signal')
identical(decimated.cascade, referenceDecimation.updatedSections28, 'biquad state')
const coefficients = Float64Array.from([...Array(4).fill(section).flat(), 0.42, -0.13])
identical(
  native.structureOnsetDerivative(mono, coefficients),
  reference.rekordboxPhraseP7FilterBody(mono, coefficients),
  'onset derivative'
)

const windows = Float64Array.from({ length: 8192 }, (_, i) =>
  i % 11 ? Math.sin(i * 0.001341) : 0.5
)
identical(
  native.structureSpectra(windows),
  reference.rekordboxPhraseRfft4096Logmag2048Batch(windows),
  'log magnitude'
)
for (const width of [1, 7, 8, 11, 16, 2048]) {
  const matrix = windows.subarray(0, 4 * width)
  const pairs = Uint32Array.of(0, 0, 1, 2, 3, 0)
  identical(
    native.structureCompareSpectra(matrix, width, pairs),
    reference.rekordboxPhraseCompute11ebbe0Pairs(matrix, 4, width, pairs),
    `similarity width ${width}`
  )
}
console.log('Verified resampling at 12 rates, FMA, stereo mix, filters, spectra and similarities.')
