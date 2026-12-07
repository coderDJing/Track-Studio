import { ipcMain } from 'electron'
import { analyzeAudioQualityFile } from '../services/audioQualityDetection/analyzeFile'
import { log } from '../log'
import type { AudioQualityDetectionResult } from '../../shared/audioQualityDetection'

export function registerAudioQualityDetectionHandlers() {
  ipcMain.handle(
    'audio:quality:detect',
    async (_event, payload: unknown): Promise<AudioQualityDetectionResult> => {
      const filePath =
        payload &&
        typeof payload === 'object' &&
        typeof (payload as { filePath?: unknown }).filePath === 'string'
          ? String((payload as { filePath: string }).filePath)
          : typeof payload === 'string'
            ? payload
            : ''
      if (!filePath.trim()) throw new Error('AUDIO_QUALITY_PATH_REQUIRED')
      try {
        return await analyzeAudioQualityFile(filePath)
      } catch (error) {
        log.error('[audio-quality] detect failed', {
          filePath,
          error: error instanceof Error ? error.message : String(error)
        })
        throw error
      }
    }
  )
}
