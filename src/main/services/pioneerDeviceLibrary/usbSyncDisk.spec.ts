import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { UsbCatalog } from './usbCatalog'
import { mergeReviewRevision, verifyResources } from './usbSyncDisk'
import { assertUsbFileContainment, optionalUsbFileHash } from './usbWriteFiles'

const temporary: string[] = []

afterEach(async () => {
  for (const dir of temporary.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

type ReviewDisk = Parameters<typeof mergeReviewRevision>[0]

async function createFixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-usb-sync-disk-'))
  temporary.push(root)
  const directory = path.join(root, 'PIONEER', 'rekordbox')
  const stage = path.join(root, '.stage')
  await fs.mkdir(directory, { recursive: true })
  await fs.mkdir(stage, { recursive: true })

  const existingAudioRel = '/Contents/Artist/Album/Track 1.mp3'
  const missingAudioRel = '/Contents/Artist/Album/ Track 2.mp3'
  const anlzRel = '/PIONEER/USBANLZ/P001/00000001/ANLZ0000.DAT'
  const existingArtRel = '/PIONEER/Artwork/00001/a1.jpg'
  const missingDeviceArtRel = '/PIONEER/Artwork/00001/a2.jpg'
  const missingOneArtRel = '/PIONEER/Artwork/00001/b2.jpg'

  const existingAudioAbs = path.join(root, 'Contents', 'Artist', 'Album', 'Track 1.mp3')
  const actualUnspacedAudioAbs = path.join(root, 'Contents', 'Artist', 'Album', 'Track 2.mp3')
  const missingAudioAbs = path.join(root, 'Contents', 'Artist', 'Album', ' Track 2.mp3')
  const anlzAbs = path.join(root, 'PIONEER', 'USBANLZ', 'P001', '00000001', 'ANLZ0000.DAT')
  const existingArtAbs = path.join(root, 'PIONEER', 'Artwork', '00001', 'a1.jpg')

  await fs.mkdir(path.dirname(existingAudioAbs), { recursive: true })
  await fs.mkdir(path.dirname(anlzAbs), { recursive: true })
  await fs.mkdir(path.dirname(existingArtAbs), { recursive: true })

  await fs.writeFile(existingAudioAbs, 'audio-1')
  await fs.writeFile(actualUnspacedAudioAbs, 'audio-2-without-leading-space')
  await fs.writeFile(anlzAbs, 'anlz-1')
  await fs.writeFile(existingArtAbs, 'art-1')

  const device: UsbCatalog = {
    content: [
      { content_id: 1, path: existingAudioRel, analysisDataFilePath: anlzRel },
      { content_id: 2, path: missingAudioRel, analysisDataFilePath: anlzRel }
    ],
    image: [
      { image_id: 1, path: existingArtRel },
      { image_id: 2, path: missingDeviceArtRel }
    ]
  }
  const one: UsbCatalog = {
    content: [
      { content_id: 1, path: existingAudioRel, analysisDataFilePath: anlzRel },
      { content_id: 2, path: missingAudioRel, analysisDataFilePath: anlzRel }
    ],
    image: [
      { image_id: 1, path: existingArtRel },
      { image_id: 2, path: missingOneArtRel }
    ]
  }
  const disk: ReviewDisk = {
    root,
    stage,
    directory,
    hashes: new Map(),
    device,
    one,
    errors: [],
    revision: 'base-revision'
  }
  const remember = async (file: string) => {
    await assertUsbFileContainment(root, file)
    return optionalUsbFileHash(file)
  }

  return {
    root,
    disk,
    one,
    existingAudioAbs,
    missingAudioAbs,
    remember
  }
}

describe('mergeReviewRevision & verifyResources with missing USB files', () => {
  it('allows preview and confirm revision matching when referenced audio and artwork are missing', async () => {
    const { disk, one, missingAudioAbs, remember } = await createFixture()
    const recorded = new Map<string, string | null>()
    const trackRemember = async (file: string) => {
      const hash = await remember(file)
      recorded.set(file, hash)
      return hash
    }

    const previewRevision = await mergeReviewRevision(disk, remember)
    const confirmRevision = await mergeReviewRevision(disk, trackRemember, one)

    expect(confirmRevision).toBe(previewRevision)
    expect(recorded.get(missingAudioAbs)).toBeNull()
  })

  it('detects changes when a missing audio file appears or an existing audio file disappears after preview', async () => {
    const { disk, one, existingAudioAbs, missingAudioAbs, remember } = await createFixture()

    const previewRevision = await mergeReviewRevision(disk, remember)

    await fs.writeFile(missingAudioAbs, 'appeared-after-preview')
    const afterAppearedRevision = await mergeReviewRevision(disk, remember, one)
    expect(afterAppearedRevision).not.toBe(previewRevision)

    await fs.unlink(missingAudioAbs)
    await fs.unlink(existingAudioAbs)
    const afterDeletedRevision = await mergeReviewRevision(disk, remember, one)
    expect(afterDeletedRevision).not.toBe(previewRevision)
  })

  it('still rejects non-file audio entries such as directories', async () => {
    const { disk, missingAudioAbs, remember } = await createFixture()
    await fs.mkdir(missingAudioAbs)

    await expect(mergeReviewRevision(disk, remember)).rejects.toThrow('音频文件无效')
  })

  it('records missing files without throwing in verifyResources', async () => {
    const { root, one, missingAudioAbs, remember } = await createFixture()
    const recorded = new Map<string, string | null>()
    const trackRemember = async (file: string) => {
      const hash = await remember(file)
      recorded.set(file, hash)
      return hash
    }

    await expect(verifyResources(root, one, trackRemember)).resolves.toBeUndefined()
    expect(recorded.get(missingAudioAbs)).toBeNull()
  })
})
