import data from './stemPreview.json'
import { registerDemoIpcHandler } from './demoIpc'

export const stemTitle = data.title
export const stemSnapshot = {
  filePath: `demo://track-studio/Dance Selections/${data.fileName}`,
  model: data.model,
  status: 'ready',
  errorMessage: null,
  vocalPath: 'demo://stems/vocals.wav',
  instPath: 'demo://stems/other.wav',
  bassPath: 'demo://stems/bass.wav',
  drumsPath: 'demo://stems/drums.wav',
  percent: 100
}

// 桌面端 readLibraryStemPreviewWaveform 从各声部读取 320 个峰值，原始精度为 1/255。
const stems = Object.fromEntries(
  Object.entries(data.stems).map(([id, values]) => [
    id,
    { peaks: values.map((value) => value / 255) }
  ])
)

registerDemoIpcHandler('library-stem:get-status', () => stemSnapshot)
registerDemoIpcHandler('library-stem:preview-waveforms', () => ({ stems }))
