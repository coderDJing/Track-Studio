import path from 'node:path'
import { libraryAudioFileExtensions } from '../../../shared/audioFormats'
import type { UsbMediaRepairPreview, UsbMediaRepairSkip } from '../../../shared/pioneerUsbCleanup'
import { encodeUsbArtwork } from './usbCleanupArtworkImage'
import type { CoverRepair } from './usbMediaRepairIndex'

type Artwork = UsbMediaRepairPreview['artwork'][number] & { bytes: Buffer }
type Variant = 'small' | 'medium'
type Read = (relative: string) => Promise<Buffer | null>
const variant = (name: string): Variant => (/_m\.jpg$/i.test(name) ? 'medium' : 'small')
const formats = new Set(libraryAudioFileExtensions())

// Require an actual baseline device JPEG before copying bytes from a peer.
// The subsequent FFmpeg decode also rejects incomplete or malformed scans.
function isDeviceJpeg(bytes: Buffer, size: Variant) {
  if (
    bytes.length < 32 ||
    bytes.readUInt16BE(0) !== 0xffd8 ||
    bytes.readUInt16BE(bytes.length - 2) !== 0xffd9
  )
    return false
  const edge = size === 'small' ? 80 : 240
  for (let offset = 2; offset + 10 <= bytes.length;) {
    if (bytes[offset] !== 0xff) return false
    const tag = bytes[offset + 1]
    const length = bytes.readUInt16BE(offset + 2)
    if (length < 2 || offset + length + 2 > bytes.length) return false
    if (tag === 0xc0)
      return (
        length >= 8 &&
        bytes[offset + 4] === 8 &&
        bytes.readUInt16BE(offset + 5) === edge &&
        bytes.readUInt16BE(offset + 7) === edge
      )
    if (tag === 0xda || tag === 0xc2) return false
    offset += length + 2
  }
  return false
}

async function embedded(owners: string[], read: Read) {
  let image: Buffer | undefined
  for (const audio of owners) {
    if (
      !/^Contents\//i.test(audio) ||
      !formats.has(path.posix.extname(audio).toLowerCase()) ||
      audio.split('/').some((part) => part.startsWith('.'))
    )
      return 'unsupported'
    const bytes = await read(audio)
    if (!bytes) return 'noArtwork'
    if (image && !bytes.equals(image)) return 'conflict'
    image = bytes
  }
  return image ?? 'noArtwork'
}

export async function resolveRepairCovers(
  group: CoverRepair,
  readPicture: Read,
  readEmbedded: Read
): Promise<Artwork[] | UsbMediaRepairSkip> {
  if (group.reason) return group.reason
  const originals: Partial<Record<Variant, Buffer>> = {}
  const images: Partial<Record<Variant, Buffer>> = {}
  for (const name of group.existing) {
    const key = variant(name)
    const data = await readPicture(name)
    if (!data || !isDeviceJpeg(data, key)) return 'conflict'
    if (originals[key] && !originals[key].equals(data)) return 'conflict'
    if (originals[key]) continue
    const rendered = await encodeUsbArtwork(data).catch(() => null)
    if (!rendered) return 'decode'
    originals[key] = data
    images[key === 'medium' ? 'small' : 'medium'] =
      key === 'medium' ? rendered.small : rendered.medium
  }

  // Prefer the original full-resolution front cover when it also reproduces
  // the surviving size. Otherwise the survivor wins (it may be a custom edit).
  let generated: Artwork['source'] = 'companion'
  const present = new Set(group.existing.map((p) => p.toLowerCase()))
  const split =
    originals.small &&
    originals.medium &&
    ![...present].some((p) => variant(p) === 'medium' && present.has(p.replace(/_m\.jpg$/, '.jpg')))
  if (split || group.missing.some((name) => !originals[variant(name)])) {
    const picture = await embedded(group.owners, readEmbedded)
    if (typeof picture === 'string') {
      if (!originals.small && !originals.medium) return picture
    } else {
      const pair = await encodeUsbArtwork(picture).catch(() => null)
      if (!pair && !originals.small && !originals.medium) return 'decode'
      if (
        pair &&
        (!originals.small || originals.small.equals(pair.small)) &&
        (!originals.medium || originals.medium.equals(pair.medium))
      ) {
        generated = 'embedded'
        Object.assign(images, pair)
      }
    }
    // Never combine two different custom edits just because one has a small
    // image and the other has the missing large size.
    if (split && generated !== 'embedded') return 'conflict'
  }
  const result: Artwork[] = []
  for (const target of group.missing) {
    const key = variant(target)
    const bytes = originals[key] ?? images[key]
    if (!bytes) return 'noArtwork'
    result.push({ path: target, source: originals[key] ? 'library' : generated, bytes })
  }
  return result
}
