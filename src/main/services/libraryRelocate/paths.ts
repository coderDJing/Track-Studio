import path from 'node:path'

// macOS 上 APFS 可保留写入时的拼法，exFAT 枚举时则可能返回分解形式。
// 只统一比较键，复制、读文件和内容校验仍使用各自卷上的实际路径。
export const relocateNameKey = (name: string): string =>
  process.platform === 'darwin' ? name.normalize('NFC') : name

export const normalizeFsPath = (value: string): string => {
  const resolved = path.resolve(String(value || '').trim())
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

export const pathsEqual = (left: string, right: string): boolean =>
  normalizeFsPath(left) === normalizeFsPath(right)

export const isPathInside = (child: string, parent: string): boolean => {
  const childPath = normalizeFsPath(child)
  const parentPath = normalizeFsPath(parent)
  if (childPath === parentPath) return false
  const relative = path.relative(parentPath, childPath)
  return (
    relative !== '' &&
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  )
}

export const toRelativePathKey = (root: string, absPath: string): string => {
  const relative = path.relative(root, absPath)
  const normalized = relocateNameKey(relative.split(path.sep).join('/'))
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}
