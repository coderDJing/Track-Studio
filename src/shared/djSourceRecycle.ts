export type DjAudioFileProof = { filePath: string; version: string }

export type DjSourceRecyclePlan = {
  libraryDir: string
  files: Array<DjAudioFileProof & { destinations: DjAudioFileProof[] }>
}

export type SetSourceRecycleRequest = {
  items: Array<{ itemId: string; filePath: string }>
  recyclePlan?: DjSourceRecyclePlan
}
