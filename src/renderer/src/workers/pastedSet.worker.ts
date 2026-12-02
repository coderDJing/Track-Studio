import { createSetMatcher, type SetMatchTrack } from '@shared/pastedSet'

let match: ReturnType<typeof createSetMatcher>
self.onmessage = (
  event: MessageEvent<{ catalog: SetMatchTrack[] } | { id: number; text: string }>
) => {
  const data = event.data
  if ('catalog' in data) {
    match = createSetMatcher(data.catalog)
    return
  }
  const rows = data.text.split(/\r\n?|\n/).flatMap((raw, i) => {
    const line = raw.trim()
    return line ? [match(line, i + 1)] : []
  })
  self.postMessage({ id: data.id, rows })
}
