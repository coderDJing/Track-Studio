import { isWindowsPathPlatform } from './filePathComparison'

/** 只检查库内相对路径，曲库根目录本身可以放在隐藏目录中。 */
export const hasHiddenLibraryPathSegment = (relativePath: string): boolean =>
  /(^|[\\/])\./.test(relativePath)

export function libraryNodeNameError(name: string, platform: string) {
  if (!name.trim()) return 'library.nameRequired'
  if (/[<>:"/\\|?*\u0000-\u001F]/.test(name)) return 'library.nameInvalidChars'
  // The library scanner skips dot-prefixed directories, including its own metadata.
  if (hasHiddenLibraryPathSegment(name)) return 'library.nameHidden'
  if (isWindowsPathPlatform(platform)) {
    if (/[ .]$/.test(name)) return 'library.nameWindowsEnding'
    if (/^(CON|PRN|AUX|NUL|(?:COM|LPT)[1-9¹²³]) *(?:\.|$)/i.test(name)) {
      return 'library.nameWindowsReserved'
    }
  }
  return ''
}
