import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const sampleRate = 16000

// Essentia.js 0.1.3's generated BeatsLoudness wrapper drops vector parameters.
// Pass the beat grid and frequency boundaries directly to the WASM algorithm.
export function measureBeatLoudness(engine, samples, times, referenceRms) {
  if (!samples.length || !samples.every(Number.isFinite))
    throw new Error('Expected finite, nonempty 16 kHz mono PCM')
  if (!times.every((t, i) => Number.isFinite(t) && (i === 0 || t > times[i - 1])))
    throw new Error('Slot times must be finite and strictly increasing')
  if (referenceRms === undefined) {
    let energy = 0
    for (const value of samples) energy += value * value
    referenceRms = Math.sqrt(energy / samples.length)
  }
  if (!Number.isFinite(referenceRms) || referenceRms < 0) throw new Error('Invalid reference RMS')
  const amplitudes = []
  const vector = (values) => engine.arrayToVector(Float32Array.from(values))
  const bands = vector([20, 150, sampleRate / 2])
  try {
    let i = 0
    while (i < times.length) {
      // Bound both WASM input size and elapsed time, including for sparse grids.
      let next = i + 1
      while (next < times.length && next - i < 64 && times[next] - times[i] <= 30) next++
      const slots = times.slice(i, next)
      const start = Math.floor((slots[0] - 0.2) * sampleRate)
      const end = Math.ceil((slots.at(-1) + 0.2) * sampleRate)
      const audio = new Float32Array(end - start)
      const left = Math.max(0, start)
      const right = Math.min(samples.length, end)
      if (left < right) audio.set(samples.subarray(left, right), left - start)
      const signal = engine.arrayToVector(audio)
      const grid = vector(slots.map((t) => t - start / sampleRate))
      try {
        const { loudness, loudnessBandRatio } = engine.algorithms.BeatsLoudness(
          signal,
          0.05,
          0.1,
          grid,
          bands,
          sampleRate
        )
        try {
          if (loudness.size() !== slots.length || loudnessBandRatio.size() !== slots.length)
            throw new Error('Essentia returned a different number of slots')
          for (let j = 0; j < slots.length; j++) {
            const ratios = loudnessBandRatio.get(j)
            try {
              const energy = loudness.get(j)
              const bass = energy * ratios.get(0)
              if (
                ratios.size() !== 2 ||
                !Number.isFinite(energy) ||
                energy < 0 ||
                !Number.isFinite(bass) ||
                bass < 0 ||
                (energy > 0 && referenceRms === 0)
              )
                throw new Error('Invalid beat energy or reference level')
              amplitudes.push(
                referenceRms > 0
                  ? [Math.sqrt(energy) / referenceRms, Math.sqrt(bass) / referenceRms]
                  : [0, 0]
              )
            } finally {
              ratios.delete()
            }
          }
        } finally {
          loudness.delete()
          loudnessBandRatio.delete()
        }
      } finally {
        grid.delete()
        signal.delete()
      }
      i = next
    }
  } finally {
    bands.delete()
  }
  return amplitudes
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [packageDir, pcmPath, slotsPath, outputPath, rms] = process.argv.slice(2)
  if (!outputPath)
    throw new Error(
      'Usage: node measure_song_beat_loudness.mjs <essentia.js-dir> <mono-16k.f32> <slots.json> <output.json> [mixture-rms]'
    )
  const { Essentia, EssentiaWASM } = createRequire(import.meta.url)(resolve(packageDir))
  const engine = new Essentia(EssentiaWASM)
  try {
    const pcm = await readFile(pcmPath)
    if (pcm.byteLength % 4) throw new Error('Partial float32 PCM sample')
    const samples = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 4)
    const times = JSON.parse(await readFile(slotsPath, 'utf8'))
    const amplitudes = measureBeatLoudness(
      engine,
      samples,
      times,
      rms === undefined ? undefined : Number(rms)
    )
    await writeFile(outputPath, JSON.stringify({ times, bandsHz: [20, 150], amplitudes }) + '\n')
  } finally {
    engine.shutdown()
  }
}
