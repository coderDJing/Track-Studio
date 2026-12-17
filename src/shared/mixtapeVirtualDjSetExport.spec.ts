import { describe, expect, it } from 'vitest'
import { buildVirtualDjSetXml } from './mixtapeVirtualDjSetExport'

describe('mixtapeVirtualDjSetExport', () => {
  it('builds VirtualDJ 8.5 database XML with beatgrid, preserved user cues, guided cues, and automix points', () => {
    const xml = buildVirtualDjSetXml({
      playlistName: 'Warehouse Peak',
      cueMode: 'guided',
      tracks: [
        {
          id: 't1',
          title: 'Acid Line',
          artist: 'DJ 303',
          filePath: 'D:\\Club\\AcidLine.flac',
          fileSize: 28400123,
          durationSec: 240,
          bpm: 128,
          firstBeatSec: 0.1,
          key: '6A',
          hotCues: [{ slot: 0, sec: 30, label: 'Acid Drop' }],
          mixOutSec: 192,
          mixOutEndSec: 207,
          mixOutAction: { bars: 8, styleTag: 'Bass Swap' }
        }
      ]
    })

    expect(xml).toContain('<VirtualDJ_Database Version="8.5">')
    expect(xml).toContain('FilePath="D:\\Club\\AcidLine.flac" FileSize="28400123"')
    expect(xml).toContain('Name="Acid Drop" Pos="30.000000" Num="1"')
    expect(xml).toContain('Name="OUT 8B · Bass Swap" Pos="192.000000"')
    expect(xml).toContain('Name="PREP 8B -&gt; Bass Swap"')
    expect(xml).toContain('Type="automix" Point="fadeEnd"')
    expect(xml).toContain('Type="automix" Point="realEnd"')
  })
})
