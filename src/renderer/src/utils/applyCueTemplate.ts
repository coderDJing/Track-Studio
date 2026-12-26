import type { ISongInfo } from 'src/types/globals'
import type { CueGenerationResult } from '@shared/cueGenerator'
import { cuePair, tagCueOwnership, type CuePair } from '@shared/cueOwnership'
import type { CueDeckWrite } from '@shared/cueBatch'

export async function cuePreviewSignature(filePath: string): Promise<string> {
  return window.electron.ipcRenderer.invoke('song:cue-template-signature', { filePath })
}

export async function applyCueTemplate(
  song: ISongInfo,
  result: CueGenerationResult,
  signature: string
): Promise<CuePair> {
  const request: CueDeckWrite = {
    signature,
    filePath: song.filePath,
    setItemId: song.setItemId,
    before: cuePair(song),
    after: cuePair(tagCueOwnership(result))
  }
  return window.electron.ipcRenderer.invoke('song:cue-template-apply', request)
}
