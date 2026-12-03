import { open } from 'node:fs/promises'

export async function previewFileResponse(filePath: string, mimeType: string, range?: string) {
  const file = await open(filePath, 'r')
  let streamOpened = false
  try {
    const entry = await file.stat()
    if (!entry.isFile()) throw new Error('Preview source is not a file')
    const { size } = entry
    const headers = {
      'Accept-Ranges': 'bytes',
      'Access-Control-Allow-Origin': '*',
      'Cross-Origin-Resource-Policy': 'cross-origin'
    }
    const match = range?.trim().match(/^bytes=(\d*)-(\d*)$/i)
    if (match && (match[1] || match[2])) {
      const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
      const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1
      if (start > end) {
        return { statusCode: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } }
      }
      const data = file.createReadStream({ start, end })
      streamOpened = true
      return {
        statusCode: 206,
        data,
        mimeType,
        headers: {
          ...headers,
          'Content-Type': mimeType,
          'Content-Range': `bytes ${start}-${end}/${size}`,
          'Content-Length': String(end - start + 1)
        }
      }
    }
    const data = file.createReadStream()
    streamOpened = true
    return {
      statusCode: 200,
      data,
      mimeType,
      headers: { ...headers, 'Content-Type': mimeType, 'Content-Length': String(size) }
    }
  } finally {
    if (!streamOpened) await file.close()
  }
}
