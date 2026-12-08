export type SetAudioProblem = {
  kind: 'missing' | 'unreadable' | 'pending' | 'decode'
  seconds?: number
}
export type SetPreflightIssue = SetAudioProblem & { itemId: string; position: number; name: string }
export type SetPreflightReport = { total: number; issues: SetPreflightIssue[] }
export type SetPreflightProgress = {
  runId: string
  total: number
  checked: number
  name: string
  issue?: SetPreflightIssue
}
