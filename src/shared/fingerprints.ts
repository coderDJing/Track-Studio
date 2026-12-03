export type FingerprintMode = 'pcm' | 'file'

export const resolveFingerprintMode = (mode: unknown): FingerprintMode =>
  mode === 'file' ? 'file' : 'pcm'

export type FingerprintAnalysisIssue = {
  path: string
  stage: 'scan' | 'eligibility' | 'analysis'
  reason?: string
}

export type FingerprintSummary = {
  durationMs: number
  scannedCount: number
  analyzeFailedCount: number
  skippedCount: number
  scanFailedCount: number
  duplicatesRemovedCount: number
  fingerprintAddedCount: number
  fingerprintAlreadyExistingCount: number
  fingerprintTotalBefore: number
  fingerprintTotalAfter: number
  fingerprintMode: FingerprintMode
  issues: FingerprintAnalysisIssue[]
}

export type FingerprintImportReceipt = {
  addedCount: number
  alreadyExistingCount: number
  totalAfter: number
  mode: FingerprintMode
}

export type FingerprintExportReceipt = {
  filePath: string
  count: number
  mode: FingerprintMode
}

export type FingerprintBackup = {
  version: 1
  mode: FingerprintMode
  fingerprints: string[]
}
