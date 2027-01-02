import { isUsbArtworkTarget } from '../../../shared/pioneerUsbCleanup'
import { usbPathKey } from './usbWritePlan'

const sharedImage = /^pioneer\/artwork\/\d{5}\/c\d+\.jpg$/

// Only adopt a shared namespace when both complete dictionaries agree. Mixing
// c with an a/b pair is legitimate and does not authorize converting old rows.
export function usesSharedUsbArtwork(device: string[], one: string[]): boolean {
  if (!device.length || device.length !== one.length) return false
  const paths = new Set(device.map(usbPathKey))
  const other = new Set(one.map(usbPathKey))
  return (
    paths.size === device.length &&
    other.size === paths.size &&
    [...paths].every((p) => sharedImage.test(p) && other.has(p))
  )
}

export const usbArtworkPair = (path: string) => [path, path.replace(/\.jpg$/i, '_m.jpg')]

const primaryKey = (value: string) => usbPathKey(value).replace(/_m\.jpg$/, '.jpg')

// Only expand a known, explicitly referenced primary. The same numeric suffix
// under another prefix is not a license to remove that other library's artwork.
export function planUsbArtworkRemoval(removed: string[], surviving: string[]) {
  const keep = new Set(surviving.filter(Boolean).map(primaryKey))
  const seen = new Set<string>()
  const deletable: string[] = []
  const protectedPaths: string[] = []
  for (const value of removed) {
    if (!value) continue
    const key = usbPathKey(value)
    if (seen.has(key)) continue
    seen.add(key)
    if (!isUsbArtworkTarget(key) || keep.has(primaryKey(key))) {
      protectedPaths.push(value)
      continue
    }
    deletable.push(...usbArtworkPair(value))
  }
  return { deletable, protectedPaths }
}
