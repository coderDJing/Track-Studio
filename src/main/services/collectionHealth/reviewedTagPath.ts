import { realpathSync } from 'node:fs'
import path from 'node:path'

export function resolveReviewedTagPath(root: string, filePath: string) {
  const canonical = realpathSync(filePath)
  const relative = path.relative(realpathSync(root), canonical)
  if (
    !relative ||
    relative === '..' ||
    relative.startsWith('..' + path.sep) ||
    path.isAbsolute(relative)
  ) {
    throw new Error('REVIEW_CHANGED')
  }
  return canonical
}
