export type InlineGridDragMode = 'single' | 'fromHere' | 'whole'

export type InlineBeatTick = {
  key: string
  sec: number
  sourceSec: number
  level: 'downbeat' | 'beat'
  leftPct: number
  leftPx: number
}

export function filterVisibleInlineBeatTicks(params: {
  lines: ReadonlyArray<{ sec: number; sourceSec: number; level: 'downbeat' | 'beat' }>
  durationSec: number
  itemWidth: number
  itemStartX: number
  scrollLeft: number
  viewportWidth: number
  minSpacingPx?: number
}): InlineBeatTick[] {
  const {
    lines,
    durationSec,
    itemWidth,
    itemStartX,
    scrollLeft,
    viewportWidth,
    minSpacingPx = 14
  } = params
  if (!lines.length || durationSec <= 0 || itemWidth <= 0) return []
  const pxPerSec = itemWidth / durationSec
  const minVisibleSec = Math.max(0, (scrollLeft - itemStartX - 80) / pxPerSec)
  const maxVisibleSec = Math.min(
    durationSec,
    (scrollLeft + viewportWidth - itemStartX + 80) / pxPerSec
  )
  const filtered: InlineBeatTick[] = []
  let lastPx = Number.NEGATIVE_INFINITY
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!
    if (line.sec < minVisibleSec || line.sec > maxVisibleSec) continue
    const leftPx = line.sec * pxPerSec
    if (leftPx - lastPx < minSpacingPx && line.level !== 'downbeat') continue
    lastPx = leftPx
    filtered.push({
      key: `${i}:${line.sourceSec.toFixed(4)}`,
      sec: line.sec,
      sourceSec: line.sourceSec,
      level: line.level,
      leftPct: (line.sec / durationSec) * 100,
      leftPx
    })
  }
  return filtered
}

export function computeInlineGridPopoverStyle(params: {
  clientX: number
  clientY: number
  viewportWidth: number
  viewportHeight: number
  width?: number
  height?: number
  pad?: number
}): { left: string; top: string; width: string } {
  const {
    clientX,
    clientY,
    viewportWidth,
    viewportHeight,
    width = 276,
    height = 270,
    pad = 8
  } = params
  const maxW = Math.min(width, viewportWidth - pad * 2)
  const left = Math.max(pad, Math.min(viewportWidth - maxW - pad, clientX - maxW / 2))
  const preferAbove = clientY - height - 16 >= pad
  const top = preferAbove
    ? Math.max(pad, clientY - height - 14)
    : Math.min(viewportHeight - height - pad, clientY + 14)
  return {
    left: `${Math.round(left)}px`,
    top: `${Math.round(top)}px`,
    width: `${Math.round(maxW)}px`
  }
}

export function formatInlineGridDragBadge(params: {
  mode: InlineGridDragMode
  deltaSourceSec: number
  percentText: string
  labels: { whole: string; fromHere: string; single: string }
}): string {
  const { mode, deltaSourceSec, percentText, labels } = params
  const ms = Math.round(deltaSourceSec * 1000)
  const signedMs = `${ms >= 0 ? '+' : ''}${ms} ms`
  if (mode === 'whole') return `${labels.whole} ${signedMs}`
  if (mode === 'fromHere') return `${labels.fromHere} ${signedMs}`
  return percentText
    ? `${labels.single} ${signedMs} (${percentText})`
    : `${labels.single} ${signedMs}`
}

export function stepInlineBpmValue(rawInput: string, fallbackBpm: number, delta: number): string {
  const parsed = Number(rawInput)
  const base = Number.isFinite(parsed) && parsed > 0 ? parsed : fallbackBpm > 0 ? fallbackBpm : 120
  const next = Math.max(20, Math.min(300, Math.round((base + delta) * 100) / 100))
  return next.toFixed(2)
}
