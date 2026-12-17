import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { UsbSyncReport } from '../../../shared/pioneerUsbSync'
import { deviceText } from './usbDeviceGeneration'
import { initialUsbMerge } from './usbInitialMerge'
import { mutateUsbOneLibraryCopy } from './usbOneLibrary'
import {
  openUsbOneLibraryDatabase,
  USB_ONE_LIBRARY_KEY,
  type UsbOneLibraryDatabaseConstructor
} from './usbOneLibraryConnection'
import { createUsbOneLibraryFixture } from './usbOneLibraryFixtureSupport'
import { UsbPdbContainer } from './usbPdbContainer'
import { UsbPdbEditor } from './usbPdbEditor'
import { pdbEntry, pdbFixture, pdbPlaylist, pdbTrack } from './usbPdbFixtures'
import { reconcileUsbCatalog, synchronizedCatalogs } from './usbReconcile'
import { testUsbCatalog } from './usbSyncFixtures'
import { buildUsbComparison } from './usbSyncPreview'
import { emptyUsbMutation } from './usbWriteModel'

const colorRow = (id: number, name: string) => {
  const text = deviceText(name)
  const buf = Buffer.alloc(8 + Math.ceil(text.length / 4) * 4)
  buf[4] = id
  buf[5] = id
  text.copy(buf, 8)
  return buf
}

describe('Pioneer USB track rating and color writeback & sync', () => {
  it('updates PDB track rating, colorId, and informationUpdateCount and enforces color table definitions', () => {
    const bytes = pdbFixture([
      { type: 0, rows: [pdbTrack(1), pdbTrack(2)] },
      { type: 6, rows: [colorRow(1, 'Pink'), colorRow(2, 'Peak Time'), colorRow(6, 'Aqua')] },
      { type: 7, rows: [pdbPlaylist(1, 'set')] },
      { type: 8, rows: [pdbEntry(1, 1, 1), pdbEntry(1, 2, 2)] }
    ])
    const editor = new UsbPdbEditor(bytes)

    // Undefined color 8 in populated table 6 is rejected atomically
    expect(() =>
      editor.apply({
        ...emptyUsbMutation(),
        attributeUpdates: [{ trackId: 1, rating: 4, colorId: 8 }]
      })
    ).toThrow(/颜色标签定义/)

    // Valid update increments informationUpdateCount (slot 2) from '' (0) -> '1'
    editor.apply({
      ...emptyUsbMutation(),
      attributeUpdates: [
        { trackId: 1, rating: 5, colorId: 2 },
        { trackId: 2, rating: 3, colorId: 6 }
      ]
    })
    const firstBytes = editor.toBuffer()
    const out = new UsbPdbContainer(firstBytes)
    const track1 = out.rows(0).find((r) => out.u32(r, 0x48) === 1)!
    const track2 = out.rows(0).find((r) => out.u32(r, 0x48) === 2)!
    expect(out.u8(track1, 88)).toBe(2)
    expect(out.u8(track1, 89)).toBe(5)
    expect(out.string(track1, out.u16(track1, 94 + 2 * 2))).toBe('1')
    expect(out.u8(track2, 88)).toBe(6)
    expect(out.u8(track2, 89)).toBe(3)
    expect(out.string(track2, out.u16(track2, 94 + 2 * 2))).toBe('1')

    // Idempotent no-op does not increment informationUpdateCount
    editor.apply({
      ...emptyUsbMutation(),
      attributeUpdates: [{ trackId: 1, rating: 5, colorId: 2 }]
    })
    const afterNoOp = new UsbPdbContainer(editor.toBuffer())
    const track1NoOp = afterNoOp.rows(0).find((r) => afterNoOp.u32(r, 0x48) === 1)!
    expect(afterNoOp.string(track1NoOp, afterNoOp.u16(track1NoOp, 94 + 2 * 2))).toBe('1')
  })

  it('updates OneLibrary SQLite rating, color_id, and informationUpdateCount with readback verification', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'frkb-usb-attr-sql-'))
    const usbRoot = path.join(tmpDir, 'usb')
    const stagedDb = path.join(tmpDir, 'stage', 'exportLibrary.db')
    fs.mkdirSync(usbRoot, { recursive: true })
    try {
      createUsbOneLibraryFixture(stagedDb)
      const Constructor =
        require('better-sqlite3-multiple-ciphers') as UsbOneLibraryDatabaseConstructor
      const setup = new Constructor(stagedDb)
      try {
        setup.pragma("cipher = 'sqlcipher'")
        setup.pragma(`key = '${USB_ONE_LIBRARY_KEY}'`)
        setup.exec(`
          ALTER TABLE content ADD COLUMN rating INTEGER DEFAULT 0;
          ALTER TABLE content ADD COLUMN color_id INTEGER DEFAULT 0;
          CREATE TABLE color (color_id INTEGER PRIMARY KEY, name TEXT);
          INSERT INTO color VALUES (1, 'Pink'), (2, 'Peak Time'), (6, 'Aqua');
        `)
      } finally {
        setup.close()
      }

      expect(() =>
        mutateUsbOneLibraryCopy(
          stagedDb,
          {
            ...emptyUsbMutation(),
            attributeUpdates: [{ trackId: 1, rating: 4, colorId: 8 }]
          },
          usbRoot
        )
      ).toThrow(/颜色标签定义/)

      mutateUsbOneLibraryCopy(
        stagedDb,
        {
          ...emptyUsbMutation(),
          attributeUpdates: [{ trackId: 1, rating: 4, colorId: 2 }]
        },
        usbRoot
      )

      // Idempotent call keeps informationUpdateCount unchanged (9 -> 10, not 11)
      mutateUsbOneLibraryCopy(
        stagedDb,
        {
          ...emptyUsbMutation(),
          attributeUpdates: [{ trackId: 1, rating: 4, colorId: 2 }]
        },
        usbRoot
      )

      const verify = openUsbOneLibraryDatabase(stagedDb, true)
      try {
        const row = verify
          .prepare(
            'SELECT rating, color_id, hasModified, informationUpdateCount FROM content WHERE content_id = 1'
          )
          .get() as Record<string, unknown>
        expect(row).toEqual({
          rating: 4,
          color_id: 2,
          hasModified: 1,
          informationUpdateCount: 10
        })
      } finally {
        verify.close()
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('reconciles unilateral color_id changes and surfaces bilateral color conflicts during sync and initial merge', () => {
    const device = testUsbCatalog()
    const one = testUsbCatalog()
    const base = testUsbCatalog()
    for (const cat of [device, one, base]) {
      cat.color = [
        { color_id: 2, name: 'Peak Time' },
        { color_id: 6, name: 'Aqua' }
      ]
    }

    // Unilateral OneLibrary color_id edit auto-reconciles
    one.content[0].color_id = 2
    const autoPlan = reconcileUsbCatalog(device, one, base)
    expect(autoPlan.conflicts).toHaveLength(0)
    expect(autoPlan.catalog.content[0].color_id).toBe(2)

    // Bilateral color_id edit raises 'color' conflict
    device.content[0].color_id = 6
    expect(synchronizedCatalogs(device, one)).toBe(false)
    const conflictPlan = reconcileUsbCatalog(device, one, base)
    expect(conflictPlan.conflicts).toHaveLength(1)
    expect(conflictPlan.conflicts[0]).toMatchObject({
      key: 'color_id:1',
      field: 'color',
      baseline: '0',
      device: '6',
      one: '2'
    })

    const syncReport: UsbSyncReport = {
      state: 'conflict',
      revision: 'rev',
      tracks: 2,
      playlists: 1,
      conflicts: [],
      actions: ['sync']
    }
    buildUsbComparison(syncReport, conflictPlan.conflicts, device, one, base)
    expect(syncReport.conflicts[0].versions?.one).toMatchObject({
      colorId: 2,
      colorName: 'Peak Time'
    })

    // Initial merge adopts non-zero color when device has 0 and preserves exact color_id 1..8
    const mergeDevice = testUsbCatalog()
    const mergeOne = testUsbCatalog()
    mergeOne.color = [{ color_id: 6, name: 'Aqua' }]
    mergeOne.content[0].color_id = 6
    const merged = initialUsbMerge(mergeDevice, mergeOne)
    expect(merged.conflicts).toHaveLength(0)
    expect(merged.catalog.content[0].color_id).toBe(6)
    expect(merged.catalog.color).toContainEqual({ color_id: 6, name: 'Aqua' })
  })
})
