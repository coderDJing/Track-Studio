import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it } from 'vitest'
import { applyMissingFileFlags, markMissingFiles } from './fileExistenceCheck'

it('clears cached missing flags after a file returns, including rows copied during a multi-batch scan', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frkb-file-check-'))
  const filePath = path.join(dir, 'track.wav')
  const rows = Array.from({ length: 65 }, (_, i) => ({
    rowKey: String(i),
    filePath,
    fileMissing: true
  }))
  rows[0].filePath = path.join(dir, 'still-missing.wav')
  try {
    await writeFile(filePath, '')
    const scan = markMissingFiles(rows)
    const snapshots = rows.map((row) => ({ ...row }))
    await scan
    const result = applyMissingFileFlags(snapshots, rows)
    expect(result.filter((row) => row.fileMissing).map((row) => row.rowKey)).toEqual(['0'])
    expect(rows.filter((row) => row.fileMissing)).toHaveLength(1)
  } finally {
    await unlink(filePath).catch(() => {})
    await rmdir(dir)
  }
})
