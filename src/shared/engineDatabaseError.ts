// Electron forwards the message across invoke(), but drops custom Error properties.
const versionPrefix = '（Engine DJ 曲库版本 '

export function engineDatabaseError(error: unknown, name: string, version: string) {
  const reason = error instanceof Error ? error.message : String(error)
  return new Error(`${reason}${versionPrefix}${version}，${name}）`, { cause: error })
}

export function engineVersionFromError(message: string) {
  const index = message.lastIndexOf(versionPrefix)
  if (index === -1) return undefined
  return /^([\d?]+\.[\d?]+\.[\d?]+)，/.exec(message.slice(index + versionPrefix.length))?.[1]
}
