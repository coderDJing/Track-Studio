import { createVNode, render } from 'vue'
import { attachAppContext } from '@renderer/utils/appContext'
import MixtapePeakDecision from '@renderer/components/mixtape/MixtapePeakDecision.vue'
import { streamCommand, type StreamMix, type StreamOptions } from './mixtapeStreamRender'

function peakDecision(peak: number, sec: number) {
  return new Promise<'seek' | 'limit' | 'cancel' | 'export'>((resolve) => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const node = createVNode(MixtapePeakDecision, {
      peak,
      sec,
      onChoose: (choice: 'seek' | 'limit' | 'cancel' | 'export') => {
        render(null, host)
        host.remove()
        resolve(choice)
      }
    })
    attachAppContext(node)
    render(node, host)
  })
}
export async function exportMaster(
  stream: StreamMix,
  seek: (sec: number) => void,
  options: StreamOptions,
  limiter: boolean
) {
  const { id } = options
  limiter = options.studioMaster?.limiter ?? limiter
  try {
    const { peak, sec } = await stream(options)
    if (options.shouldAbort()) throw Error('mixtape.outputCancelled')
    if (
      !options.sample &&
      peak > 1 &&
      !limiter &&
      !(options.destination.outputFormat === 'wav' && options.destination.bitDepth === 32)
    ) {
      const choice = await peakDecision(peak, sec)
      if (choice === 'seek') {
        seek(sec)
        return null
      }
      if (choice === 'cancel') return null
      limiter = choice === 'limit'
    }
    options.onProgress({
      stageKey: 'mixtape.outputProgressFinalizing',
      done: 98,
      total: 100,
      percent: 98
    })
    const outputPath = await streamCommand(id, 'finish', {
      ...(options.studioMaster ? { studioMaster: options.studioMaster } : {}),
      limiter: limiter && options.studioMaster ? 'studio' : limiter
    })
    return { ok: true, outputPath }
  } catch (err) {
    if (options.shouldAbort()) throw Error('mixtape.outputCancelled', { cause: err })
    throw err
  } finally {
    await streamCommand(id, 'cancel')
  }
}
