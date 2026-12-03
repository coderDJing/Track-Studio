import { isWindowsPathPlatform } from './filePathComparison'

export function libraryNodeNameError(name: string, platform: string) {
  if (!name.trim()) return 'library.nameRequired'
  if (/[<>:"/\\|?*\u0000-\u001F]/.test(name)) return 'library.nameInvalidChars'
  // The library scanner skips dot-prefixed directories, including its own metadata.
  if (name.startsWith('.')) return 'library.nameHidden'
  if (isWindowsPathPlatform(platform)) {
    if (/[ .]$/.test(name)) return 'library.nameWindowsEnding'
    if (/^(CON|PRN|AUX|NUL|(?:COM|LPT)[1-9¹²³]) *(?:\.|$)/i.test(name)) {
      return 'library.nameWindowsReserved'
    }
  }
  return ''
}
