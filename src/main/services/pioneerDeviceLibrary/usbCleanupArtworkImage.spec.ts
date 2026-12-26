// pnpm exec vitest run src/main/services/pioneerDeviceLibrary/usbCleanupArtworkImage.spec.ts
import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { ensureExecutableOnMac, resolveBundledFfmpegPath } from '../../ffmpeg'
import { encodeUsbArtwork, readEmbeddedArtwork, readPickedArtwork } from './usbCleanupArtworkImage'

vi.mock('electron', () => ({ app: { isPackaged: false } }))

let root: string
let red: Buffer
let blue: Buffer
let png: Buffer

function ffmpeg(args: string[], input?: Buffer) {
  return execFileSync(resolveBundledFfmpegPath(), ['-v', 'error', '-nostdin', ...args, 'pipe:1'], {
    input,
    windowsHide: true
  })
}

function solid(color: string, size: string, codec = 'mjpeg') {
  return ffmpeg([
    '-f',
    'lavfi',
    '-i',
    'color=' + color + ':size=' + size + ',format=rgba',
    '-frames:v',
    '1',
    '-c:v',
    codec,
    '-f',
    'image2pipe'
  ])
}

beforeAll(async () => {
  await ensureExecutableOnMac(resolveBundledFfmpegPath())
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'track-studio-usb-art-'))
  red = solid('red', '160x320')
  blue = solid('blue', '180x180')
  png = solid('blue@0.5', '320x160', 'png')
})

afterAll(async () => {
  if (root) await fs.rm(root, { recursive: true, force: true })
})

function picture(type: number, bytes: Buffer) {
  const data = Buffer.concat([Buffer.from('\0image/jpeg\0'), Buffer.from([type, 0]), bytes])
  const header = Buffer.alloc(10)
  header.write('APIC')
  header.writeUInt32BE(data.length, 4)
  return Buffer.concat([header, data])
}

async function embedded(...frames: Buffer[]) {
  const file = path.join(root, 'track.mp3')
  const tag = Buffer.concat(frames)
  const n = tag.length
  const header = Buffer.from([
    73,
    68,
    51,
    3,
    0,
    0,
    n >> 21,
    (n >> 14) & 127,
    (n >> 7) & 127,
    n & 127
  ])
  const frame = Buffer.alloc(417)
  frame.writeUInt32BE(0xfffb9000)
  const audio = Buffer.concat([header, tag, frame, frame, frame])
  await fs.writeFile(file, audio)
  const result = await readEmbeddedArtwork(file)
  expect(await fs.readFile(file)).toEqual(audio)
  return result
}

it('uses the unique front cover or an unambiguous unlabeled picture and never rewrites audio', async () => {
  expect(await embedded(picture(4, red), picture(3, blue))).toEqual(blue)
  expect(await embedded(picture(0, red), picture(0, red))).toEqual(red)
  expect(await embedded(picture(3, red), picture(3, blue))).toBeNull()
  expect(await embedded(picture(0, red), picture(0, blue))).toBeNull()
  expect(await embedded(picture(4, blue))).toBeNull()
  expect(await embedded()).toBeNull()
})

it('creates baseline JPEGs, preserving aspect ratio and flattening transparency against black', async () => {
  for (const [name, data] of [
    ['portrait.jpg', red],
    ['landscape.png', png]
  ] as const) {
    const file = path.join(root, name)
    await fs.writeFile(file, data)
    const { small, medium } = await encodeUsbArtwork(await readPickedArtwork(file))
    for (const [edge, image] of [
      [80, small],
      [240, medium]
    ] as const) {
      const start = image.indexOf(Buffer.from([0xff, 0xc0]))
      expect(start).toBeGreaterThan(0)
      expect(image.readUInt16BE(start + 5)).toBe(edge)
      expect(image.readUInt16BE(start + 7)).toBe(edge)
      const rgb = ffmpeg(
        ['-i', 'pipe:0', '-frames:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo'],
        image
      )
      expect(rgb.length).toBe(edge * edge * 3)
      const pixel = (x: number, y: number) => {
        const offset = (y * edge + x) * 3
        return [...rgb.subarray(offset, offset + 3)]
      }
      const mid = edge / 2
      if (data === red) {
        expect(Math.max(...pixel(4, mid), ...pixel(edge - 5, mid))).toBeLessThan(10)
        expect(pixel(mid, 4)[0]).toBeGreaterThan(235)
      } else {
        expect(Math.max(...pixel(mid, 4), ...pixel(mid, edge - 5))).toBeLessThan(10)
        const blueChannel = pixel(4, mid)[2]
        expect(blueChannel).toBeGreaterThan(110)
        expect(blueChannel).toBeLessThan(145)
      }
    }
    expect(await fs.readFile(file)).toEqual(data)
  }
})

it('rejects remote paths, oversized files and malformed or truncated images before returning a preview', async () => {
  await expect(readPickedArtwork('https://example.invalid/test.png')).rejects.toThrow()
  await expect(readEmbeddedArtwork('//example.invalid/test.mp3')).rejects.toThrow()
  const file = path.join(root, 'oversized.jpg')
  await fs.writeFile(file, red)
  await fs.truncate(file, 16 * 1024 * 1024 + 1)
  await expect(readPickedArtwork(file)).rejects.toThrow()
  await expect(encodeUsbArtwork(png.subarray(0, -4))).rejects.toThrow()
  const huge = Buffer.from(png)
  huge.writeUInt32BE(1_000_000, 16)
  await expect(encodeUsbArtwork(huge)).rejects.toThrow()
  const oversizedJpeg = Buffer.from(red)
  const frame = oversizedJpeg.indexOf(Buffer.from([0xff, 0xc0]))
  oversizedJpeg.writeUInt16BE(6000, frame + 5)
  oversizedJpeg.writeUInt16BE(6000, frame + 7)
  await expect(encodeUsbArtwork(oversizedJpeg)).rejects.toThrow()
  const corrupt = Buffer.from(red)
  corrupt.fill(0, 4, corrupt.length - 2)
  await expect(encodeUsbArtwork(corrupt)).rejects.toThrow()
})
