import { beforeEach, describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({
  create: vi.fn(),
  disposeInput: vi.fn()
}))

vi.mock('onnxruntime-node', () => ({
  InferenceSession: { create: mock.create },
  Tensor: class {
    constructor(
      _type: string,
      readonly data: Float32Array,
      readonly dims: readonly number[]
    ) {}
    dispose = mock.disposeInput
  }
}))

const frames = new Float32Array(187 * 96)
const output = () => ({ data: new Float32Array([1, 2]), dispose: vi.fn() })

describe('song energy ONNX inference', () => {
  beforeEach(() => {
    vi.resetModules()
    mock.create.mockReset()
    mock.disposeInput.mockClear()
  })

  it('keeps all patches in order across full batches and a partial last batch', async () => {
    const { runArousalInference } = await import('./songEnergyInference')
    const starts = Array.from({ length: 19 }, (_, index) => index * 2)
    const mel = new Float32Array((187 + starts[starts.length - 1]) * 96)
    for (const start of starts) mel[start * 96] = start

    type Input = { data: Float32Array; dims: number[] }
    const batchSizes: number[] = []
    const embedding = ({ melspectrogram }: { melspectrogram: Input }) => {
      const [size, frames, bands] = melspectrogram.dims
      batchSizes.push(size)
      expect(melspectrogram.data.length).toBe(size * frames * bands)
      const data = Float32Array.from(
        { length: size },
        (_, i) => melspectrogram.data[i * frames * bands]
      )
      return { embeddings: { data } }
    }
    const head = (feeds: Record<string, { data: Float32Array }>) => {
      const input = feeds['model/Placeholder:0'].data
      const data = new Float32Array(input.length * 2)
      input.forEach((value, index) => {
        data[index * 2 + 1] = value
      })
      return { 'model/Identity:0': { data } }
    }
    mock.create
      .mockResolvedValueOnce({ run: embedding })
      .mockResolvedValueOnce({ run: head })
      .mockResolvedValueOnce({ run: head })
    const predictions = await runArousalInference(mel, starts)
    expect(batchSizes.length).toBeGreaterThan(1)
    expect(batchSizes[batchSizes.length - 1]).toBeLessThan(batchSizes[0])
    expect(predictions).toEqual({ deam: starts, emomusic: starts })
  })

  it('waits for the other head before releasing its input when one head fails', async () => {
    const { runArousalInference } = await import('./songEnergyInference')
    const shared = output()
    const successful = output()
    const error = new Error('prediction failed')
    let finish!: (value: Record<string, ReturnType<typeof output>>) => void
    let signalStarted!: () => void
    const started = new Promise<void>((resolve) => {
      signalStarted = resolve
    })
    const pending = new Promise<Record<string, ReturnType<typeof output>>>((resolve) => {
      finish = resolve
    })
    const embeddingRun = vi.fn().mockResolvedValue({ embeddings: shared })
    mock.create
      .mockResolvedValueOnce({ run: embeddingRun })
      .mockResolvedValueOnce({ run: vi.fn().mockRejectedValue(error) })
      .mockResolvedValueOnce({
        run: () => {
          signalStarted()
          return pending
        }
      })

    const checked = expect(runArousalInference(frames, [0])).rejects.toBe(error)
    await started
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(shared.dispose).not.toHaveBeenCalled()
    expect(mock.disposeInput).not.toHaveBeenCalled()
    finish({ 'model/Identity:0': successful })
    await checked
    expect(successful.dispose).toHaveBeenCalledTimes(1)
    expect(shared.dispose).toHaveBeenCalledTimes(1)
    expect(mock.disposeInput).toHaveBeenCalledTimes(1)
  })

  it('releases partially created sessions and can load again after a failure', async () => {
    const { runArousalInference } = await import('./songEnergyInference')
    const first = { release: vi.fn().mockResolvedValue(undefined) }
    const third = { release: vi.fn().mockResolvedValue(undefined) }
    const error = new Error('failed to initialize prediction head')
    mock.create
      .mockResolvedValueOnce(first)
      .mockRejectedValueOnce(error)
      .mockResolvedValueOnce(third)
    await expect(runArousalInference(frames, [0])).rejects.toBe(error)
    expect(first.release).toHaveBeenCalledTimes(1)
    expect(third.release).toHaveBeenCalledTimes(1)
    mock.create
      .mockResolvedValueOnce({ run: vi.fn().mockResolvedValue({ embeddings: output() }) })
      .mockResolvedValueOnce({ run: vi.fn().mockResolvedValue({ 'model/Identity:0': output() }) })
      .mockResolvedValueOnce({ run: vi.fn().mockResolvedValue({ 'model/Identity:0': output() }) })
    await expect(runArousalInference(frames, [0])).resolves.toEqual({
      deam: [2],
      emomusic: [2]
    })
  })
})
