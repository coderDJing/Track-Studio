import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { captureSourceVersions, recyclableSources } from './sourceRetention'

let directory: string
let source: string
let destination: string
beforeEach(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-retain-original-'))
  source = path.join(directory, 'source.wav')
  destination = path.join(directory, 'stored.wav')
  await fs.writeFile(source, 'original data')
  await fs.copyFile(source, destination)
})
afterEach(async () => {
  await fs.rm(directory, { recursive: true, force: true })
})

it('keeps originals already referenced in other playlists, including path aliases', async () => {
  const alias = path.join(directory, 'other-playlist.wav')
  await fs.link(source, alias)
  const versions = await captureSourceVersions([source])
  expect(
    await recyclableSources([source], [destination], [destination], versions, [alias])
  ).toEqual([])
  expect(
    await recyclableSources([source], [destination], [destination], versions, [source])
  ).toEqual([])
  expect(await recyclableSources([source], [destination], [destination], versions)).toEqual([
    expect.objectContaining({
      filePath: source,
      version: expect.any(String),
      destinations: [{ filePath: destination, version: expect.any(String) }]
    })
  ])
})

it('keeps originals that change after copying starts and returns one entry per untouched file', async () => {
  const edited = path.join(directory, 'edited.wav')
  const stored = path.join(directory, 'stored-edit.wav')
  await fs.writeFile(edited, 'earlier')
  await fs.copyFile(edited, stored)
  const versions = await captureSourceVersions([source, edited])
  await fs.writeFile(edited, 'updates')
  expect(
    await recyclableSources(
      [source, source, edited],
      [destination, destination, stored],
      [destination, stored],
      versions
    )
  ).toEqual([expect.objectContaining({ filePath: source })])
})
