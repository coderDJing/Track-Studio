// Run: pnpm exec vitest run src/main/services/mixtapeExportComment.spec.ts
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { parseFile } from 'music-metadata'
import { expect, it } from 'vitest'
import { readMixtapeExportComment } from './mixtapeExportComment'

const ffmpeg = path.resolve(
  'vendor/ffmpeg',
  `${process.platform}-${process.arch}`,
  process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
)
const provenance = 'FRKB Mixtape [0d523337-61ac-483f-8e22-7122ca6ff597] 夜场 Demo'

it.skipIf(!existsSync(ffmpeg)).each([
  ['mp3', ['-c:a', 'libmp3lame']],
  ['wav', ['-c:a', 'pcm_s16le']],
  ['wav', ['-c:a', 'pcm_s24le']],
  ['wav', ['-c:a', 'pcm_f32le']],
  ['wav', ['-c:a', 'pcm_f32le', '-rf64', 'always']]
])('reads exported %s project comments with encoder options %j', async (extension, options) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-export-comment-'))
  const file = path.join(directory, `session.${extension}`)
  try {
    execFileSync(
      ffmpeg,
      [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'anullsrc',
        '-t',
        '0.2',
        '-metadata',
        `comment=${provenance}`,
        ...options,
        file
      ],
      { windowsHide: true }
    )
    expect(await readMixtapeExportComment(await parseFile(file), file)).toBe(provenance)
  } finally {
    await fs.rm(directory, { recursive: true, force: true })
  }
})
