import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import {
  defaultAutoImportConfig,
  type AutoImportConfig,
  type AutoImportFile
} from '../../../shared/autoImport'
import { mainFilePathKey } from '../../filePathComparison'
import { writeConfigFile } from '../../configFileWriter'
import url from '../../url'

type Outcome = 'ignored' | 'imported' | 'duplicate' | 'failed' | 'existing' | 'copying'

export type WatchHistory = {
  config: AutoImportConfig
  primed: boolean
  records: Record<string, Outcome>
}

export function isConfig(value: unknown): value is AutoImportConfig {
  if (!value || typeof value !== 'object') return false
  const config = value as Partial<AutoImportConfig>
  return (
    typeof config.enabled === 'boolean' &&
    typeof config.folder === 'string' &&
    config.folder.length < 32768 &&
    !config.folder.includes('\0') &&
    typeof config.playlistId === 'string' &&
    config.playlistId.length < 1024 &&
    typeof config.analyze === 'boolean' &&
    typeof config.deduplicate === 'boolean' &&
    typeof config.recursive === 'boolean' &&
    (config.mode === 'prompt' || config.mode === 'automatic')
  )
}

const digest = (text: string) => createHash('sha256').update(text).digest('hex')
export const fileId = (file: AutoImportFile) =>
  digest(mainFilePathKey(file.path) + '\0' + file.revision)

export function emptyHistory(): WatchHistory {
  return { config: defaultAutoImportConfig(), primed: false, records: {} }
}

// Watch roots are machine-local. Never sync them with a shared or exported library.
export function watchHistory(databaseDir: string) {
  const file = path.join(
    url.userDataDir,
    'config',
    'auto-import',
    digest(mainFilePathKey(databaseDir)) + '.json'
  )
  return {
    async load(): Promise<WatchHistory> {
      let text: string
      try {
        text = await readFile(file, 'utf8')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptyHistory()
        throw error
      }
      const data: WatchHistory = JSON.parse(text)
      if (
        !isConfig(data?.config) ||
        typeof data.primed !== 'boolean' ||
        !data.records ||
        typeof data.records !== 'object' ||
        Array.isArray(data.records)
      ) {
        throw Error('Invalid watched folder settings')
      }
      for (const [key, status] of Object.entries(data.records)) {
        if (
          !/^[a-f0-9]{64}$/.test(key) ||
          !['ignored', 'imported', 'duplicate', 'failed', 'existing', 'copying'].includes(status)
        ) {
          throw Error('Invalid watched file record')
        }
        // A crash may have happened after the copy but before its receipt. Never auto-retry it.
        if (status === 'copying') data.records[key] = 'failed'
      }
      return data
    },
    save: (history: WatchHistory) => writeConfigFile(file, history)
  }
}
