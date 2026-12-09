import { execFile } from 'child_process'
import { app } from 'electron'
import zhCNSettingsLocale from '../../renderer/src/i18n/locales/zh-CN/settings.json'
import enUSSettingsLocale from '../../renderer/src/i18n/locales/en-US/settings.json'
import store from '../store'
import { log } from '../log'
import { persistSettingConfig } from '../settingsPersistence'

const WINDOWS_LEGACY_CONTEXT_MENU_REG_PATH = 'HKCU\\Software\\Classes\\*\\shell\\PlayWithFRKB'

const runRegCommand = (args: string[]): Promise<string> => {
  return new Promise((resolve, reject) => {
    execFile('reg', args, { windowsHide: true }, (error, stdout) => {
      if (error) return reject(error)
      resolve(stdout)
    })
  })
}

const quoteCommandArgument = (value: string): string =>
  `"${String(value || '').replace(/"/g, '\\"')}"`

const appendCommandArgument = (args: string[], value: string): void => {
  const trimmed = String(value || '').trim()
  if (!trimmed) return
  args.push(quoteCommandArgument(trimmed))
}

const appendDevEnvArgument = (args: string[], name: string, value: unknown): void => {
  const normalized = String(value || '').trim()
  if (!normalized) return
  appendCommandArgument(args, `${name}=${normalized}`)
}

const resolveDevElectronAppPath = (): string => {
  if (app.isPackaged) return ''
  try {
    const appPath = app.getAppPath()
    return appPath ? appPath : ''
  } catch {
    return ''
  }
}

const appendDevContextMenuArgs = (args: string[]): void => {
  if (app.isPackaged) return
  appendDevEnvArgument(args, '--frkb-dev-instance', process.env.FRKB_DEV_INSTANCE)
  appendDevEnvArgument(args, '--frkb-dev-user-data-dir', process.env.FRKB_DEV_USER_DATA_DIR)
  appendDevEnvArgument(args, '--frkb-dev-database-url', process.env.FRKB_DEV_DATABASE_URL)
  appendDevEnvArgument(args, '--frkb-dev-server-port', process.env.FRKB_DEV_SERVER_PORT)
  appendDevEnvArgument(args, '--frkb-electron-renderer-url', process.env.ELECTRON_RENDERER_URL)
}

const buildWindowsContextMenuCommand = (): string => {
  const args = [quoteCommandArgument(process.execPath)]
  const devAppPath = resolveDevElectronAppPath()
  if (devAppPath) {
    args.push(quoteCommandArgument(devAppPath))
    appendDevContextMenuArgs(args)
  }
  args.push('"%1"')
  return args.join(' ')
}

const getNormalizedExtensions = (): string[] => {
  if (process.platform !== 'win32') return []
  const extensions = Array.isArray(store.settingConfig.audioExt) ? store.settingConfig.audioExt : []
  const normalized = extensions
    .map((ext) => {
      const trimmed = String(ext || '').trim()
      if (!trimmed) return ''
      return trimmed.startsWith('.') ? trimmed : `.${trimmed}`
    })
    .filter(Boolean)
  const unique = Array.from(new Set(normalized.map((ext) => ext.toLowerCase())))
  unique.sort()
  return unique
}

const getWindowsContextMenuPaths = (): string[] => {
  return getNormalizedExtensions().map(
    (ext) => `HKCU\\Software\\Classes\\SystemFileAssociations\\${ext}\\shell\\PlayWithFRKB`
  )
}

const getWindowsContextMenuCommandPaths = (): string[] => {
  return getWindowsContextMenuPaths().map((p) => `${p}\\command`)
}

const readWindowsRegistryDefaultValue = async (regPath: string): Promise<string> => {
  try {
    const stdout = await runRegCommand(['query', regPath, '/ve'])
    for (const line of String(stdout || '').split(/\r?\n/)) {
      const markerIndex = line.indexOf('REG_SZ')
      if (markerIndex === -1) continue
      return line.slice(markerIndex + 'REG_SZ'.length).trim()
    }
  } catch {}
  return ''
}

const hasExpectedWindowsContextMenuCommand = async (expectedCommand: string): Promise<boolean> => {
  const commandPaths = getWindowsContextMenuCommandPaths()
  if (commandPaths.length === 0) return false
  for (const commandPath of commandPaths) {
    if ((await readWindowsRegistryDefaultValue(commandPath)) !== expectedCommand) return false
  }
  return true
}

const removeLegacyWindowsContextMenu = async (): Promise<void> => {
  if (process.platform !== 'win32') return
  try {
    await runRegCommand(['delete', WINDOWS_LEGACY_CONTEXT_MENU_REG_PATH, '/f'])
  } catch {}
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const getCurrentLocaleId = (): 'zh-CN' | 'en-US' =>
  store.settingConfig?.language === 'enUS' ? 'en-US' : 'zh-CN'

const tContextMenu = (key: string): string => {
  const messages: Record<'zh-CN' | 'en-US', Record<string, unknown>> = {
    'zh-CN': zhCNSettingsLocale as Record<string, unknown>,
    'en-US': enUSSettingsLocale as Record<string, unknown>
  }
  const localeId = getCurrentLocaleId()
  const parts = key.split('.')
  let current: unknown = messages[localeId]
  for (const part of parts) {
    if (isRecord(current) && part in current) current = current[part]
    else return key
  }
  return typeof current === 'string' ? current : key
}

async function ensureWindowsContextMenu(): Promise<void> {
  if (process.platform !== 'win32') return
  const displayName = tContextMenu('settings.explorerContextMenuLabel')
  const command = buildWindowsContextMenuCommand()
  const shellPaths = getWindowsContextMenuPaths()
  const commandPaths = getWindowsContextMenuCommandPaths()
  await removeLegacyWindowsContextMenu()
  for (let i = 0; i < shellPaths.length; i++) {
    const shellPath = shellPaths[i]
    const commandPath = commandPaths[i]
    try {
      await runRegCommand(['add', shellPath, '/ve', '/d', displayName, '/f'])
      await runRegCommand(['add', shellPath, '/v', 'Icon', '/d', process.execPath, '/f'])
      await runRegCommand(['add', commandPath, '/ve', '/d', command, '/f'])
    } catch (error) {
      log.error('注册 Windows 右键菜单失败', { path: shellPath, error })
    }
  }
}

const buildContextMenuSignature = (): string => {
  if (process.platform !== 'win32') return ''
  const payload = {
    command: buildWindowsContextMenuCommand(),
    execPath: process.execPath || '',
    exts: getNormalizedExtensions(),
    label: tContextMenu('settings.explorerContextMenuLabel')
  }
  return JSON.stringify(payload)
}

async function ensureWindowsContextMenuIfNeeded(): Promise<void> {
  if (process.platform !== 'win32') return
  const signature = buildContextMenuSignature()
  if (!signature) return
  const stored = String(store.settingConfig.windowsContextMenuSignature || '')
  // 检测翻译是否失败（返回原始 key），如果是则强制更新
  const label = tContextMenu('settings.explorerContextMenuLabel')
  const translationFailed = label === 'settings.explorerContextMenuLabel'
  if (
    stored === signature &&
    !translationFailed &&
    (await hasExpectedWindowsContextMenuCommand(buildWindowsContextMenuCommand()))
  )
    return
  await ensureWindowsContextMenu()
  store.settingConfig.windowsContextMenuSignature = signature
  await persistSettingConfig()
}

async function removeWindowsContextMenu(): Promise<void> {
  if (process.platform !== 'win32') return
  const shellPaths = getWindowsContextMenuPaths()
  for (const shellPath of shellPaths) {
    try {
      await runRegCommand(['delete', shellPath, '/f'])
    } catch (error) {
      log.error('删除 Windows 右键菜单失败', { path: shellPath, error })
    }
  }
  await removeLegacyWindowsContextMenu()
}

let menuUpdates: Promise<void> = Promise.resolve()

export function syncWindowsContextMenu(): Promise<void> {
  const update = menuUpdates.then(async () => {
    if (store.settingConfig.enableExplorerContextMenu) {
      await ensureWindowsContextMenuIfNeeded()
    } else {
      await removeWindowsContextMenu()
      if ('windowsContextMenuSignature' in store.settingConfig) {
        delete store.settingConfig.windowsContextMenuSignature
        await persistSettingConfig()
      }
    }
  })
  menuUpdates = update.catch(() => {})
  return update
}

export async function hasWindowsContextMenu(): Promise<boolean> {
  const commandPaths = [
    ...getWindowsContextMenuCommandPaths(),
    `${WINDOWS_LEGACY_CONTEXT_MENU_REG_PATH}\\command`
  ]
  for (const commandPath of commandPaths) {
    try {
      await runRegCommand(['query', commandPath])
      return true
    } catch {}
  }
  return false
}
