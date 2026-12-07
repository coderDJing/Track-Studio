import type { AudioQualityDetectionResult } from '@shared/audioQualityDetection'
import openAudioQualityDialog from '@renderer/components/audioQualityDialog'
import confirm from '@renderer/components/confirmDialog'
import { t } from '@renderer/utils/translate'

export async function detectAudioQualityForFile(input: {
  filePath: string
  songTitle?: string
}): Promise<void> {
  const filePath = String(input.filePath || '').trim()
  if (!filePath) {
    await confirm({
      title: t('dialog.hint'),
      content: [t('audioQuality.analyzeFailed', { error: 'missing path' })],
      confirmShow: false
    })
    return
  }
  await openAudioQualityDialog({ filePath, songTitle: input.songTitle })
}

export async function invokeAudioQualityDetect(
  filePath: string
): Promise<AudioQualityDetectionResult> {
  return (await window.electron.ipcRenderer.invoke('audio:quality:detect', {
    filePath
  })) as AudioQualityDetectionResult
}
