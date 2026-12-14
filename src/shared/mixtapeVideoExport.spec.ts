import { describe, expect, it } from 'vitest'
import {
  buildMixtapeVideoAssSubtitles,
  buildMixtapeVideoFilterComplex,
  escapeFfmpegFilterPath,
  formatAssTimestamp
} from './mixtapeVideoExport'

describe('mixtapeVideoExport', () => {
  it('formats ASS timestamps and escapes Windows paths safely for ffmpeg filters', () => {
    expect(formatAssTimestamp(0)).toBe('0:00:00.00')
    expect(formatAssTimestamp(65.432)).toBe('0:01:05.43')
    expect(formatAssTimestamp(3661.5)).toBe('1:01:01.50')
    expect(escapeFfmpegFilterPath("C:\\Users\\dj's\\mix, [1]\\overlay.ass")).toBe(
      "C\\:/Users/dj\\'s/mix\\, \\[1\\]/overlay.ass"
    )
  })

  it('builds timed ASS chapter overlays with next-track preview', () => {
    const ass = buildMixtapeVideoAssSubtitles({
      mixTitle: 'Friday Night Set',
      totalDurationSec: 180,
      chapters: [
        { title: 'Intro Anthem', artist: 'DJ Alpha', startSec: 0 },
        { title: 'Peak Hour {VIP}', artist: 'DJ Beta', startSec: 95.5 }
      ]
    })
    expect(ass).toContain('Dialogue: 0,0:00:00.00,0:03:00.00,MixHeader,,0,0,0,,Friday Night Set')
    expect(ass).toContain('TRACK 01 / 02')
    expect(ass).toContain('Intro Anthem')
    expect(ass).toContain('NEXT · DJ Beta - Peak Hour \\{VIP\\}')
    expect(ass).toContain('Dialogue: 1,0:01:35.50,0:03:00.00,TrackTitle')
  })

  it('constructs a valid ffmpeg filter_complex graph with audio filters and ASS overlay', () => {
    const graph = buildMixtapeVideoFilterComplex({
      assFilePath: 'D:\\tmp\\overlay.ass',
      audioFilters: ['alimiter=limit=0.98855:level=0:latency=1']
    })
    expect(graph).toContain('[0:a]alimiter=limit=0.98855:level=0:latency=1,asplit=2[aout][avis]')
    expect(graph).toContain('showwaves=s=1680x280')
    expect(graph).toContain("ass=filename='D\\:/tmp/overlay.ass'[vout]")
  })
})
