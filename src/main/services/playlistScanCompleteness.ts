export function isCompletePlaylistScan(result: {
  perf: { skippedCount: number; failedCount: number }
}): boolean {
  return result.perf.skippedCount === 0 && result.perf.failedCount === 0
}
