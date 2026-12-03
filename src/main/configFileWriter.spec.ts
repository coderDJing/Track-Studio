// Run: pnpm exec vitest run src/main/configFileWriter.spec.ts
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { persistSettingConfig, persistSettingConfigSync } from './settingsPersistence'
import { loadLayoutConfigSync, persistLayoutConfig, persistLayoutConfigSync } from './layoutConfig'
import store from './store'
import url, { setUserDataDir } from './url'

vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir() } }))
vi.mock('./log', () => ({ log: { error: vi.fn() } }))

const previousDir = url.userDataDir
let dir: string
beforeEach(async () => {
  dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'frkb-config-writer-'))
  setUserDataDir(dir)
})
afterEach(async () => {
  vi.restoreAllMocks()
  setUserDataDir(previousDir)
  await fs.promises.rm(dir, { recursive: true, force: true })
})

const readSettings = async () =>
  JSON.parse(await fs.promises.readFile(url.settingConfigFileUrl, 'utf8'))
const save = (databaseUrl: string) => persistSettingConfig({ ...store.settingConfig, databaseUrl })

it('preserves the last complete settings file on replacement failure and allows the next save', async () => {
  await save('before')
  const replace = vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => {
    throw new Error('busy')
  })
  await expect(save('failed')).rejects.toThrow('busy')
  expect((await readSettings()).databaseUrl).toBe('before')
  expect(await fs.promises.readdir(path.dirname(url.settingConfigFileUrl))).toEqual([
    'settingConfig.json'
  ])
  replace.mockRestore()
  await save('retry')
  expect((await readSettings()).databaseUrl).toBe('retry')
})

it('keeps partial writes out of the live config and continues an already queued save', async () => {
  await save('original')
  const writeFile = fs.promises.writeFile.bind(fs.promises)
  vi.spyOn(fs.promises, 'writeFile').mockImplementationOnce(async (file) => {
    await writeFile(file, '{"partial":')
    expect((await readSettings()).databaseUrl).toBe('original')
    throw new Error('disk full')
  })
  const failed = save('incomplete')
  const queued = save('complete')
  await expect(failed).rejects.toThrow('disk full')
  await queued
  expect((await readSettings()).databaseUrl).toBe('complete')
  expect(await fs.promises.readdir(path.dirname(url.settingConfigFileUrl))).toEqual([
    'settingConfig.json'
  ])
})

it('keeps a later synchronous save ahead of writes already queued or staged', async () => {
  await save('before')
  const writeFile = fs.promises.writeFile.bind(fs.promises)
  let staged!: () => void
  const waiting = new Promise<void>((resolve) => {
    staged = resolve
  })
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  vi.spyOn(fs.promises, 'writeFile').mockImplementationOnce(async (...args) => {
    await writeFile(...args)
    staged()
    await gate
  })
  const first = save('slow')
  const second = save('queued')
  await waiting
  try {
    expect((await readSettings()).databaseUrl).toBe('before')
    persistSettingConfigSync({ ...store.settingConfig, databaseUrl: 'newest' })
  } finally {
    release()
    await Promise.all([first, second])
  }
  expect(await readSettings()).toMatchObject({ databaseUrl: 'newest' })
  expect(await readSettings()).not.toHaveProperty('audioOutputDeviceId')
})

it('captures settings at invocation and loads the latest overlapping window layout', async () => {
  const config = { ...store.settingConfig, audioExt: ['.mp3'] }
  const writing = persistSettingConfig(config)
  config.audioExt.push('.wav')
  await writing
  expect((await readSettings()).audioExt).toEqual(['.mp3'])
  await Promise.all([
    persistLayoutConfig({ mainWindowWidth: 1600 }),
    persistLayoutConfig({ mainWindowWidth: 1900 })
  ])
  expect(loadLayoutConfigSync().mainWindowWidth).toBe(1900)
})

it('preserves the final window bounds when a divider save is queued during close', async () => {
  const layout = loadLayoutConfigSync()
  const queued = persistLayoutConfig(layout)
  persistLayoutConfigSync({ ...layout, mainWindowWidth: 1700, miniPlayerWindowX: -420 })
  await queued
  expect(loadLayoutConfigSync()).toMatchObject({ mainWindowWidth: 1700, miniPlayerWindowX: -420 })
})
