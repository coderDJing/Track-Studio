import fs from 'node:fs/promises'
import path from 'node:path'

const NAME_BYTES = 255
const MAX_NAME_CANDIDATES = 10_000

function fitName(stem: string, tail: string) {
  let remaining = NAME_BYTES - Buffer.byteLength(tail)
  let prefix = ''
  for (const character of stem) {
    remaining -= Buffer.byteLength(character)
    if (remaining < 0) break
    prefix += character
  }
  return prefix + tail
}

export async function resolveUniqueRecycleFileName(directory: string, fileName: string) {
  const extension = path.extname(fileName)
  const ext = Buffer.byteLength(extension) > NAME_BYTES / 2 ? '' : extension
  const base = path.basename(fileName, ext)
  const isOccupied = async (candidate: string) => {
    try {
      await fs.lstat(path.join(directory, candidate))
      return true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
      throw error
    }
  }
  const initialName = fitName(base, ext)
  if (!(await isOccupied(initialName))) return initialName

  const match = /^(.*)\s*\((\d+)\)$/.exec(base)
  const suffix = Number(match?.[2])
  const hasSuffix = Boolean(
    match?.[1].trimEnd() &&
    Number.isSafeInteger(suffix) &&
    suffix > 0 &&
    suffix < Number.MAX_SAFE_INTEGER - MAX_NAME_CANDIDATES
  )
  const stem = hasSuffix ? match![1].trimEnd() : base
  const start = hasSuffix ? suffix + 1 : 1
  for (let offset = 0; offset < MAX_NAME_CANDIDATES; offset++) {
    const candidate = fitName(stem, `(${start + offset})${ext}`)
    if (!(await isOccupied(candidate))) return candidate
  }
  throw new Error('RECYCLE_BIN_NAME_UNAVAILABLE')
}
