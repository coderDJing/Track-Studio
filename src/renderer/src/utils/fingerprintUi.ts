import type { FingerprintMode } from '@shared/fingerprints'
import { t } from '@renderer/utils/translate'

export const fingerprintModeLabel = (mode: FingerprintMode): string =>
  t(mode === 'file' ? 'fingerprints.modeFile' : 'fingerprints.modePCM')

export function fingerprintErrorLabel(error: unknown): string {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  const detail = message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
  switch (detail) {
    case 'NO_ELIGIBLE_AUDIO':
      return t('fingerprints.noEligibleTracks')
    case 'FINGERPRINT_TASK_RUNNING':
      return t('import.waitForTask')
    case 'FINGERPRINT_MODE_MISMATCH':
      return t('fingerprints.backupModeMismatch')
    case 'FINGERPRINT_EXPORT_DESTINATION_UNAVAILABLE':
      return t('convert.outputUnavailable')
    case 'FINGERPRINT_DATABASE_UNAVAILABLE':
    case 'FINGERPRINT_DATABASE_CHANGED':
      return t('fingerprints.databaseUnavailable')
    case 'LIBRARY_MERGE_IN_PROGRESS':
      return t('convert.libraryBusy')
    case 'FINGERPRINT_INVALID_BACKUP':
      return t('fingerprints.notValidFile')
  }
  return detail || t('common.unknownError')
}
