interface SongsAreaScrollCarrierInfo {
  carrier: HTMLElement | null
  host: HTMLElement | null
  viewport: HTMLElement | null
  content: HTMLElement | null
  height: number
  top: number
  left: number
}

const isScrollable = (element: HTMLElement | null | undefined) => {
  if (!element) return false
  return (
    (element.clientHeight > 0 && element.scrollHeight > element.clientHeight + 1) ||
    (element.clientWidth > 0 && element.scrollWidth > element.clientWidth + 1)
  )
}

const pushCandidate = (list: HTMLElement[], element: HTMLElement | null | undefined) => {
  if (!element || list.includes(element)) return
  list.push(element)
}

export function detectSongsAreaScrollCarrier(
  explicitElement?: HTMLElement | null,
  fallbackElement?: HTMLElement | null
): SongsAreaScrollCarrierInfo {
  const explicit = explicitElement instanceof HTMLElement ? explicitElement : null
  const fallback = fallbackElement instanceof HTMLElement ? fallbackElement : null
  const hostSelector = '[data-overlayscrollbars], .os-host'
  const viewportSelector = '[data-overlayscrollbars-viewport], .os-viewport'
  const host =
    (explicit?.closest(hostSelector) as HTMLElement | null) ||
    (fallback?.closest(hostSelector) as HTMLElement | null) ||
    (explicit?.matches?.(hostSelector) ? explicit : null) ||
    (fallback?.matches?.(hostSelector) ? fallback : null) ||
    null
  const viewport =
    (explicit?.matches?.(viewportSelector) ? explicit : null) ||
    ((host?.querySelector(viewportSelector) as HTMLElement | null) ?? null)
  const content =
    (explicit?.classList?.contains('os-content') ? explicit : null) ||
    ((host?.querySelector('.os-content') as HTMLElement | null) ?? null)
  const candidates: HTMLElement[] = []
  pushCandidate(candidates, explicit)
  pushCandidate(candidates, viewport)
  pushCandidate(candidates, content)
  pushCandidate(candidates, host)
  pushCandidate(candidates, fallback)

  const carrier = candidates.find((element) => isScrollable(element)) ?? candidates[0] ?? null

  return {
    carrier,
    host,
    viewport,
    content,
    height: carrier?.clientHeight || 0,
    top: carrier?.scrollTop || 0,
    left: carrier?.scrollLeft || 0
  }
}
