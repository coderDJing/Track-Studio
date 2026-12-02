import fs from 'node:fs/promises'
import path from 'node:path'

async function fileIdentity(file: string) {
  const stat = await fs.stat(file, { bigint: true })
  if (!stat.isFile()) return undefined
  if (stat.ino) return `inode:${stat.dev}:${stat.ino}`
  const resolved = await fs.realpath(file)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

// Only release originals once all destinations are present in the saved playlist.
// File identity protects aliases and case variants on case-insensitive volumes.
export async function recyclableSources(
  sources: string[],
  destinations: string[],
  members: string[]
) {
  if (!sources.length || sources.length !== destinations.length) return []
  const normalize = (file: string) =>
    process.platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file)
  const stored = new Set(members.map(normalize))
  if (destinations.some((file) => !stored.has(normalize(file)))) return []
  try {
    const protectedFiles = new Set(await Promise.all(destinations.map(fileIdentity)))
    if (protectedFiles.has(undefined)) return []
    const identities = await Promise.all(sources.map(fileIdentity))
    return sources.filter((_source, i) => identities[i] && !protectedFiles.has(identities[i]))
  } catch {
    return []
  }
}
