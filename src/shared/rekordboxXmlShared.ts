export function escapeRekordboxXmlAttribute(value: string): string {
  return String(value || '')
    .replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '')
    .replace(/&/g, '&amp;')
    .replace(/'/g, '&apos;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function encodeRekordboxPathSegment(segment: string): string {
  return encodeURIComponent(segment).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  )
}

export function formatRekordboxLocationUri(filePath: string): string {
  const posix = String(filePath || '').replace(/\\/g, '/')
  const encoded = posix
    .split('/')
    .map((segment, index) => {
      // Preserve Windows drive letter colon (e.g. "D:")
      if (index === 0 && /^[A-Za-z]:$/.test(segment)) return segment
      return encodeRekordboxPathSegment(segment)
    })
    .join('/')
  const prefix = encoded.startsWith('/') ? 'file://localhost' : 'file://localhost/'
  return prefix + encoded
}

export function formatRekordboxSeconds(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0.000'
  return sec.toFixed(3)
}
