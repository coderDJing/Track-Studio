import { existsSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import path from 'node:path'
import * as ort from 'onnxruntime-node'
import { MEL_BAND_COUNT, PATCH_FRAME_COUNT } from './songEnergyMel'

// On large Windows CPUs two analysis workers can otherwise compete for the
// entire machine. Smaller batches also reduce the embedding model's working set.
const EMBEDDING_THREADS = 12
const limitCpuThreads =
  process.platform === 'win32' &&
  process.arch === 'x64' &&
  availableParallelism() >= 2 * EMBEDDING_THREADS
const MODEL_BATCH_SIZE = limitCpuThreads ? 4 : 16
const MODEL_DIRECTORY_PARTS = ['resources', 'models', 'song-energy'] as const
const EMBEDDING_MODEL_FILE = 'msd-musicnn-1.onnx'
const DEAM_MODEL_FILE = 'deam-msd-musicnn-2.onnx'
const EMOMUSIC_MODEL_FILE = 'emomusic-msd-musicnn-2.onnx'
const EMBEDDING_INPUT = 'melspectrogram'
const EMBEDDING_OUTPUT = 'embeddings'
const AROUSAL_INPUT = 'model/Placeholder:0'
const AROUSAL_OUTPUT = 'model/Identity:0'

type SongEnergyModelSessions = {
  embedding: ort.InferenceSession
  deam: ort.InferenceSession
  emomusic: ort.InferenceSession
}

let modelSessionsPromise: Promise<SongEnergyModelSessions> | null = null

// Each head reads the same embedding. Wait for both before releasing their shared input.
const acquireAll = async <T>(
  requests: Promise<T>[],
  release: (value: T) => void | Promise<void>
): Promise<T[]> => {
  const settled = await Promise.allSettled(requests)
  const values = settled.flatMap((item) => (item.status === 'fulfilled' ? [item.value] : []))
  const failed = settled.find((item) => item.status === 'rejected')
  if (failed) {
    await Promise.allSettled(values.map(async (value) => release(value)))
    throw failed.reason
  }
  return values
}

const resolveModelDirectory = () => {
  const resourceRoot = process.resourcesPath || ''
  const candidates = [
    path.resolve(process.cwd(), ...MODEL_DIRECTORY_PARTS),
    path.resolve(resourceRoot, 'app.asar.unpacked', ...MODEL_DIRECTORY_PARTS),
    path.resolve(resourceRoot, ...MODEL_DIRECTORY_PARTS)
  ]
  const resolved = candidates.find(
    (candidate) =>
      existsSync(path.join(candidate, EMBEDDING_MODEL_FILE)) &&
      existsSync(path.join(candidate, DEAM_MODEL_FILE)) &&
      existsSync(path.join(candidate, EMOMUSIC_MODEL_FILE))
  )
  if (!resolved) {
    throw new Error(`song energy models missing: ${candidates.join(', ')}`)
  }
  return resolved
}

const loadModelSessions = async (): Promise<SongEnergyModelSessions> => {
  const modelDirectory = resolveModelDirectory()
  const sessionOptions: ort.InferenceSession.SessionOptions = {
    executionProviders: ['cpu'],
    graphOptimizationLevel: 'all'
  }
  const embeddingOptions = limitCpuThreads
    ? { ...sessionOptions, intraOpNumThreads: EMBEDDING_THREADS }
    : sessionOptions
  const headOptions = limitCpuThreads ? { ...sessionOptions, intraOpNumThreads: 1 } : sessionOptions
  const [embedding, deam, emomusic] = await acquireAll(
    [
      ort.InferenceSession.create(
        path.join(modelDirectory, EMBEDDING_MODEL_FILE),
        embeddingOptions
      ),
      ort.InferenceSession.create(path.join(modelDirectory, DEAM_MODEL_FILE), headOptions),
      ort.InferenceSession.create(path.join(modelDirectory, EMOMUSIC_MODEL_FILE), headOptions)
    ],
    (session) => session.release()
  )
  return { embedding, deam, emomusic }
}

const getModelSessions = () => {
  if (!modelSessionsPromise) {
    modelSessionsPromise = loadModelSessions().catch((error) => {
      modelSessionsPromise = null
      throw error
    })
  }
  return modelSessionsPromise
}

const readFloatTensorData = (tensor: ort.Tensor): Float32Array | Float64Array => {
  if (tensor.data instanceof Float32Array || tensor.data instanceof Float64Array) {
    return tensor.data
  }
  throw new Error(`unexpected song energy model tensor type: ${tensor.type}`)
}

export const disposeOnnxValues = (
  values: Array<unknown> | Record<string, unknown> | null | undefined
) => {
  if (!values) return
  const items = Array.isArray(values) ? values : Object.values(values)
  for (const value of items) {
    const dispose = (value as { dispose?: unknown } | null)?.dispose
    if (typeof dispose === 'function') {
      try {
        dispose.call(value)
      } catch {
        // Ignore double-dispose; native tensors must still be released on the happy path.
      }
    }
  }
}

export const runArousalInference = async (
  frames: Float32Array,
  patchStarts: readonly number[],
  onPhase?: (phase: string) => void
) => {
  onPhase?.('energy:model-sessions')
  const sessions = await getModelSessions()
  const deamPredictions: number[] = []
  const emomusicPredictions: number[] = []
  const valuesPerPatch = PATCH_FRAME_COUNT * MEL_BAND_COUNT

  const batchBuffer = new Float32Array(
    Math.min(MODEL_BATCH_SIZE, patchStarts.length) * valuesPerPatch
  )
  for (let batchStart = 0; batchStart < patchStarts.length; batchStart += MODEL_BATCH_SIZE) {
    const batchStarts = patchStarts.slice(batchStart, batchStart + MODEL_BATCH_SIZE)
    const inputData = batchBuffer.subarray(0, batchStarts.length * valuesPerPatch)
    for (let patchIndex = 0; patchIndex < batchStarts.length; patchIndex += 1) {
      const sourceStart = batchStarts[patchIndex] * MEL_BAND_COUNT
      inputData.set(
        frames.subarray(sourceStart, sourceStart + valuesPerPatch),
        patchIndex * valuesPerPatch
      )
    }
    onPhase?.(`energy:embedding-batch:${batchStart}/${patchStarts.length}`)
    const inputTensor = new ort.Tensor('float32', inputData, [
      batchStarts.length,
      PATCH_FRAME_COUNT,
      MEL_BAND_COUNT
    ])
    type OnnxRunResult = Awaited<ReturnType<ort.InferenceSession['run']>>
    let embeddingOutputs: OnnxRunResult | undefined
    let deamOutputs: OnnxRunResult | undefined
    let emomusicOutputs: OnnxRunResult | undefined
    try {
      embeddingOutputs = await sessions.embedding.run({ [EMBEDDING_INPUT]: inputTensor })
      const embeddings = embeddingOutputs[EMBEDDING_OUTPUT]
      if (!embeddings) throw new Error('MusiCNN embedding output missing')
      onPhase?.(`energy:arousal-batch:${batchStart}/${patchStarts.length}`)
      ;[deamOutputs, emomusicOutputs] = await acquireAll<OnnxRunResult>(
        [
          sessions.deam.run({ [AROUSAL_INPUT]: embeddings }),
          sessions.emomusic.run({ [AROUSAL_INPUT]: embeddings })
        ],
        disposeOnnxValues
      )
      const deamTensor = deamOutputs[AROUSAL_OUTPUT]
      const emomusicTensor = emomusicOutputs[AROUSAL_OUTPUT]
      if (!deamTensor || !emomusicTensor) throw new Error('song energy arousal output missing')
      const deamData = readFloatTensorData(deamTensor)
      const emomusicData = readFloatTensorData(emomusicTensor)
      if (deamData.length !== batchStarts.length * 2 || emomusicData.length !== deamData.length) {
        throw new Error(
          `unexpected song energy output lengths: ${deamData.length}, ${emomusicData.length}`
        )
      }
      for (let patchIndex = 0; patchIndex < batchStarts.length; patchIndex += 1) {
        deamPredictions.push(Number(deamData[patchIndex * 2 + 1]))
        emomusicPredictions.push(Number(emomusicData[patchIndex * 2 + 1]))
      }
    } finally {
      disposeOnnxValues([inputTensor])
      disposeOnnxValues(embeddingOutputs)
      disposeOnnxValues(deamOutputs)
      disposeOnnxValues(emomusicOutputs)
    }
  }
  return { deam: deamPredictions, emomusic: emomusicPredictions }
}
