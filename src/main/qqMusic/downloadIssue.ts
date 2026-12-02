import type { QqDownloadIssue } from '@shared/qqMusic'

export class QqDownloadError extends Error {
  constructor(
    readonly issue: QqDownloadIssue,
    message: string
  ) {
    super(message)
  }
}

export function getQqDownloadIssue(error: unknown): QqDownloadIssue {
  return error instanceof QqDownloadError ? error.issue : 'failed'
}
