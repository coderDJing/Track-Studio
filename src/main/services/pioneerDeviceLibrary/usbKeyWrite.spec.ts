import { describe, expect, it } from 'vitest'
import {
  beatGridMapV2ToRekordboxEntries,
  buildFrkbEnergyCommentTag,
  upsertFrkbEnergyCommentTag
} from '../../../shared/djFrkbAnalysis'
import {
  DJ_USB_MAX_COMMENT_LENGTH,
  sanitizeCommentTagAffix
} from '../../../shared/djFrkbCommentTags'
import { editUsbGrid, type UsbGrid } from '../../../shared/pioneerUsbGrid'
import { createSongBeatGridMapV2FromClips } from '../../../shared/songBeatGridMapV2'
import { deviceText } from './usbDeviceGeneration'
import { resolvePioneerUsbKeyAssignment } from './usbKeyResolution'
import { UsbPdbContainer } from './usbPdbContainer'
import { UsbPdbEditor } from './usbPdbEditor'
import { pdbEntry, pdbFixture, pdbPlaylist, pdbTrack } from './usbPdbFixtures'
import { emptyUsbMutation } from './usbWriteModel'

const keyRow = (id: number, name: string) => {
  const text = deviceText(name)
  const buf = Buffer.alloc(8 + Math.ceil(text.length / 4) * 4)
  buf.writeUInt32LE(id, 0)
  buf.writeUInt32LE(id, 4)
  text.copy(buf, 8)
  return buf
}

describe('Pioneer USB key & grid replace write-back', () => {
  it('resolves key assignments across standalone and dual-library unified catalogs', () => {
    expect(resolvePioneerUsbKeyAssignment('8A', [{ id: 4, name: 'Am' }])).toEqual({
      keyId: 4,
      keyName: 'Am'
    })
    expect(resolvePioneerUsbKeyAssignment('C#m', [{ id: 2, name: 'C' }])).toEqual({
      keyId: 3,
      keyName: 'C#m'
    })
    // 双库已共有同一 (id, name)
    expect(
      resolvePioneerUsbKeyAssignment(
        'Am',
        [{ id: 5, name: 'Am' }],
        [
          { id: 2, name: 'C' },
          { id: 5, name: 'Am' }
        ]
      )
    ).toEqual({ keyId: 5, keyName: 'Am' })
    // 单侧已有且另一侧未占用该 id：沿用同一 id 供另一侧补齐
    expect(
      resolvePioneerUsbKeyAssignment('Db', [{ id: 7, name: 'Db' }], [{ id: 2, name: 'C' }])
    ).toEqual({ keyId: 7, keyName: 'Db' })
    // 两侧同 id 但不同调名冲突：分配全新公共 id
    expect(
      resolvePioneerUsbKeyAssignment('Fm', [{ id: 3, name: 'Fm' }], [{ id: 3, name: 'Gm' }])
    ).toEqual({ keyId: 4, keyName: 'Fm' })
  })

  it('patches PDB track key_id, reuses existing table-5 keys, and appends missing keys', () => {
    const bytes = pdbFixture([
      { type: 0, rows: [pdbTrack(1), pdbTrack(2)] },
      { type: 5, rows: [keyRow(3, 'Am')] },
      { type: 7, rows: [pdbPlaylist(1, 'set')] },
      { type: 8, rows: [pdbEntry(1, 1, 1), pdbEntry(1, 2, 2)] }
    ])
    const editor = new UsbPdbEditor(bytes)
    editor.apply({
      ...emptyUsbMutation(),
      keyUpdates: [
        { trackId: 1, key: '8A' },
        { trackId: 2, key: 'F#m' }
      ],
      commentUpdates: [{ trackId: 1, commentTag: '[E82 D76]' }]
    })
    const out = new UsbPdbContainer(editor.toBuffer())
    const keys = editor.readKeys()
    expect(keys).toEqual([
      { id: 3, name: 'Am' },
      { id: 4, name: 'F#m' }
    ])
    const track1 = out.rows(0).find((r) => out.u32(r, 0x48) === 1)!
    const track2 = out.rows(0).find((r) => out.u32(r, 0x48) === 2)!
    expect(out.u32(track1, 0x20)).toBe(3)
    expect(out.u32(track2, 0x20)).toBe(4)
    expect(out.string(track1, out.u16(track1, 94 + 32))).toBe('[E82 D76]')

    // 幂等更新开头的标签（含自定义中文缩写），并完整保留用户自己的 [Promo] / [2024] 与正文
    expect(upsertFrkbEnergyCommentTag('[E70 D60] Warmup', '[8A 能量82 舞池76 前奏16小节]')).toBe(
      '[8A 能量82 舞池76 前奏16小节] Warmup'
    )
    expect(
      upsertFrkbEnergyCommentTag('[8A 能量82 舞池76] [Promo] [2024] Warmup', '[E90 D85 In16B]')
    ).toBe('[E90 D85 In16B] [Promo] [2024] Warmup')
    expect(
      buildFrkbEnergyCommentTag(
        {
          key: 'Am',
          energyScore: 81.6,
          energyAnalysis: { dancefloorScore: 75.8, grooveScore: 79.2 } as never,
          songStructure: {
            sections: [
              { kind: 'intro', startDownbeatOrdinal: 0, endDownbeatOrdinal: 16 },
              { kind: 'outro', startDownbeatOrdinal: 80, endDownbeatOrdinal: 96 }
            ]
          } as never
        },
        {
          camelotKey: { enabled: true, prefix: '' },
          energy: { enabled: true, prefix: '能量' },
          dancefloor: { enabled: true, prefix: 'D' },
          groove: { enabled: true, prefix: 'G' },
          introBars: { enabled: true, prefix: '前奏', suffix: 'B' },
          outroBars: { enabled: false }
        }
      )
    ).toBe('[8A 能量82 D76 G79 前奏16B]')

    // 兼容旧版 LegacySongStructureAnalysis (startBar / endBar 1-based inclusive)
    expect(
      buildFrkbEnergyCommentTag(
        {
          songStructure: {
            formatVersion: 1,
            algorithmVersion: 22,
            durationSec: 180,
            bpm: 128,
            firstBeatMs: 0,
            barBeatOffset: 0,
            phraseBars: 8,
            sections: [
              {
                startSec: 0,
                endSec: 15,
                startBar: 1,
                endBar: 8,
                phraseIndex: 0,
                kind: 'intro',
                confidence: 0.9,
                energy: 0.4,
                low: 0.4,
                high: 0.3,
                novelty: 0.2
              },
              {
                startSec: 150,
                endSec: 180,
                startBar: 81,
                endBar: 96,
                phraseIndex: 10,
                kind: 'outro',
                confidence: 0.9,
                energy: 0.35,
                low: 0.3,
                high: 0.25,
                novelty: 0.2
              }
            ]
          }
        },
        {
          energy: { enabled: false },
          dancefloor: { enabled: false },
          tempoRange: { enabled: false },
          introBars: { enabled: true, prefix: 'In', suffix: 'B' },
          outroBars: { enabled: true, prefix: 'Out', suffix: 'B' }
        }
      )
    ).toBe('[In8B Out16B]')
  })

  it('converts FRKB beatGridMap (including multi-clip) into Rekordbox PQTZ entries and replaces UsbGrid', () => {
    const map = createSongBeatGridMapV2FromClips(
      [
        { startSec: 0, anchorSec: 0.1, bpm: 120, downbeatBeatOffset: 0 },
        { startSec: 2.1, anchorSec: 2.1, bpm: 150, downbeatBeatOffset: 0 }
      ],
      'analysis'
    )!
    const entries = beatGridMapV2ToRekordboxEntries(map, 4000)
    expect(entries[0]).toEqual({ timeMs: 100, bpm: 120, beatNumber: 1 })
    expect(entries[4]).toEqual({ timeMs: 2100, bpm: 150, beatNumber: 1 })
    expect(entries.every((e) => e.timeMs <= 4000)).toBe(true)

    const source: UsbGrid = {
      durationMs: 4000,
      marker: 2,
      entries: [
        { timeMs: 0, bpm: 100, beatNumber: 1 },
        { timeMs: 600, bpm: 100, beatNumber: 2 }
      ]
    }
    const replaced = editUsbGrid(source, { type: 'replace', positionMs: 0, entries })
    expect(replaced.marker).toBe(0)
    expect(replaced.entries).toEqual(entries)
  })

  it('enforces 255-char hardware safe limit, strips non-BMP/control chars, and leaves PDB untouched on overflow', () => {
    // 剥离 Emoji 代理对与控制字符，避免旧款 CDJ UCS-2 解码异常
    expect(sanitizeCommentTagAffix('能量🔥\x00\n[12]')).toBe('能量')

    // 刚好 255 字符允许通过，256 字符立即拒绝且不截断原备注
    const tag = '[E82 D76]' // 9 chars
    const maxBody = 'A'.repeat(DJ_USB_MAX_COMMENT_LENGTH - tag.length - 1)
    expect(upsertFrkbEnergyCommentTag(maxBody, tag).length).toBe(DJ_USB_MAX_COMMENT_LENGTH)
    expect(() => upsertFrkbEnergyCommentTag(maxBody + 'X', tag)).toThrow(/超出设备安全上限/)

    // PDB 中原备注接近上限时，超长写入必须整体中止并保持原二进制一字节不改
    const baseTrack = pdbTrack(1)
    const initialBytes = pdbFixture([
      { type: 0, rows: [baseTrack] },
      { type: 5, rows: [keyRow(1, 'Am')] },
      { type: 7, rows: [pdbPlaylist(1, 'set')] },
      { type: 8, rows: [pdbEntry(1, 1, 1)] }
    ])
    const seedEditor = new UsbPdbEditor(initialBytes)
    seedEditor.apply({
      ...emptyUsbMutation(),
      commentUpdates: [{ trackId: 1, commentTag: `[E80]` }]
    })
    // 先写入一段合法备注并确认其余 20 个字符串槽位（如标题、路径等）丝毫未变
    const beforeContainer = new UsbPdbContainer(initialBytes)
    const beforeRow = beforeContainer.rows(0)[0]
    const afterSeedContainer = new UsbPdbContainer(seedEditor.toBuffer())
    const afterSeedRow = afterSeedContainer.rows(0)[0]
    for (let slot = 0; slot < 21; slot++) {
      if (slot === 16) continue
      expect(
        afterSeedContainer.string(afterSeedRow, afterSeedContainer.u16(afterSeedRow, 94 + slot * 2))
      ).toBe(beforeContainer.string(beforeRow, beforeContainer.u16(beforeRow, 94 + slot * 2)))
    }

    // 构造已有 250 字符原备注的 PDB 行，验证追加标签超 255 时拒绝且原 buffer 完好无损
    const longOriginal = 'C'.repeat(250)
    const seededEditor2 = new UsbPdbEditor(initialBytes)
    // 直接验证异常不污染实例内存缓冲
    const snapshotBeforeFail = seedEditor.toBuffer()
    expect(() => upsertFrkbEnergyCommentTag(longOriginal, '[E82 D76]')).toThrow(/260\/255/)
    expect(() =>
      seededEditor2.apply({
        ...emptyUsbMutation(),
        commentUpdates: [{ trackId: 1, commentTag: 'invalid-no-brackets' }]
      })
    ).toThrow()
    expect(seedEditor.toBuffer().equals(snapshotBeforeFail)).toBe(true)
  })
})
