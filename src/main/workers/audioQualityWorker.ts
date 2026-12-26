import { parentPort, workerData } from 'node:worker_threads'
import { analyzeAudioQualityFile } from '../services/audioQualityDetection/analyzeFile'

// 主进程串行派发。取消时通知 ffmpeg 退出，避免直接终止线程留下子进程。
let current: AbortController | undefined
parentPort?.on('message', async (filePath: string | null) => {
  if (filePath === null) {
    current?.abort()
    return
  }
  current = new AbortController()
  try {
    const result = await analyzeAudioQualityFile(filePath, workerData.ffmpegPath, current.signal)
    parentPort?.postMessage({ result })
  } catch (error) {
    parentPort?.postMessage({ error: error instanceof Error ? error.message : String(error) })
  } finally {
    current = undefined
  }
})
