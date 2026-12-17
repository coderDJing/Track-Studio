import { describe, expect, it } from 'vitest'
import {
  buildMixtapeVideoAssSubtitles,
  buildMixtapeVideoCoverSegments,
  buildMixtapeVideoFilterComplex,
  escapeFfmpegFilterPath,
  formatAssTimestamp,
  resolveVideoDimensions
} from './mixtapeVideoExport'

describe('mixtapeVideoExport', () => {
  it('formats ASS timestamps, dimensions, and escapes Windows paths safely for ffmpeg filters', () => {
    expect(formatAssTimestamp(0)).toBe('0:00:00.00')
    expect(formatAssTimestamp(65.432)).toBe('0:01:05.43')
    expect(formatAssTimestamp(3661.5)).toBe('1:01:01.50')
    expect(resolveVideoDimensions('16:9')).toEqual({ width: 1920, height: 1080 })
    expect(resolveVideoDimensions('9:16')).toEqual({ width: 1080, height: 1920 })
    expect(escapeFfmpegFilterPath("C:\\Users\\dj's\\mix, [1]\\overlay.ass")).toBe(
      "C\\:/Users/dj\\'s/mix\\, \\[1\\]/overlay.ass"
    )
  })

  it('builds timed ASS chapter overlays for both landscape and portrait layouts', () => {
    const ass = buildMixtapeVideoAssSubtitles({
      mixTitle: 'Friday Night Set',
      totalDurationSec: 180,
      aspect: '9:16',
      hasCovers: true,
      chapters: [
        { title: 'Intro Anthem', artist: 'DJ Alpha', startSec: 0 },
        { title: 'Peak Hour {VIP}', artist: 'DJ Beta', startSec: 95.5 }
      ]
    })
    expect(ass).toContain('PlayResX: 1080')
    expect(ass).toContain('PlayResY: 1920')
    expect(ass).toContain('Dialogue: 0,0:00:00.00,0:03:00.00,MixHeader,,0,0,0,,Friday Night Set')
    expect(ass).toContain('TRACK 01 / 02')
    expect(ass).toContain('NEXT · DJ Beta - Peak Hour \\{VIP\\}')
    expect(ass).toContain('NextCountdown,,0,0,0,,NEXT IN 15s · DJ Beta - Peak Hour \\{VIP\\}')
    expect(ass).toContain(
      'NextCountdown,,0,0,0,,{\\fad(0,180)}NEXT IN 1s · DJ Beta - Peak Hour \\{VIP\\}'
    )

    const noCountdownAss = buildMixtapeVideoAssSubtitles({
      mixTitle: 'Friday Night Set',
      totalDurationSec: 180,
      showCountdown: false,
      chapters: [
        { title: 'Intro Anthem', artist: 'DJ Alpha', startSec: 0 },
        { title: 'Peak Hour {VIP}', artist: 'DJ Beta', startSec: 95.5 }
      ]
    })
    expect(noCountdownAss).toContain('NEXT · DJ Beta - Peak Hour \\{VIP\\}')
    expect(noCountdownAss).not.toContain('NEXT IN ')
  })

  it('resolves custom poster fallback and override cover timelines with contiguous segment merging', () => {
    const fallbackSegments = buildMixtapeVideoCoverSegments({
      totalDurationSec: 180,
      customInputIndex: 1,
      customMode: 'fallback',
      trackInputs: [
        { startSec: 0, inputIndex: undefined },
        { startSec: 60, inputIndex: undefined },
        { startSec: 120, inputIndex: 2 }
      ]
    })
    expect(fallbackSegments).toEqual([
      { inputIndex: 1, startSec: 0, endSec: 120 },
      { inputIndex: 2, startSec: 120, endSec: 180 }
    ])

    const overrideSegments = buildMixtapeVideoCoverSegments({
      totalDurationSec: 180,
      customInputIndex: 1,
      customMode: 'override',
      trackInputs: [
        { startSec: 0, inputIndex: 2 },
        { startSec: 90, inputIndex: 3 }
      ]
    })
    expect(overrideSegments).toEqual([{ inputIndex: 1, startSec: 0, endSec: 180 }])
  })

  it('builds ffmpeg filter_complex for waveform, spectrum, minimal, and timed cover overlays', () => {
    const waveGraph = buildMixtapeVideoFilterComplex({
      assFilePath: 'D:\\tmp\\overlay.ass',
      totalDurationSec: 120,
      audioFilters: ['alimiter=limit=0.98855:level=0:latency=1']
    })
    expect(waveGraph).toContain(
      '[0:a]alimiter=limit=0.98855:level=0:latency=1,asplit=2[aout][avis]'
    )
    expect(waveGraph).toContain('showwaves=s=1680x280')
    expect(waveGraph).toContain("ass=filename='D\\:/tmp/overlay.ass'[vout]")

    const portraitCoverGraph = buildMixtapeVideoFilterComplex({
      assFilePath: 'D:\\tmp\\overlay.ass',
      totalDurationSec: 60,
      aspect: '9:16',
      visualizer: 'spectrum',
      covers: [{ inputIndex: 1, startSec: 0, endSec: 60 }]
    })
    expect(portraitCoverGraph).toContain('showspectrum=s=928x308')
    expect(portraitCoverGraph).toContain('gblur=sigma=28')
    expect(portraitCoverGraph).toContain("enable='between(t,0.000,60.000)'")

    const minimalGraph = buildMixtapeVideoFilterComplex({
      assFilePath: 'D:\\tmp\\overlay.ass',
      totalDurationSec: 30,
      visualizer: 'minimal',
      theme: 'clubGold'
    })
    expect(minimalGraph).not.toContain('showwaves')
    expect(minimalGraph).not.toContain('showspectrum')
    expect(minimalGraph).toContain('[0:a]anull[aout]')
    expect(minimalGraph).toContain('color=c=#14110b')
    expect(minimalGraph).toContain('color=c=#f59e0b')

    const assWithWatermark = buildMixtapeVideoAssSubtitles({
      mixTitle: 'Club Night',
      totalDurationSec: 60,
      theme: 'neonPurple',
      watermark: '@djalex'
    })
    expect(assWithWatermark).toContain('Watermark,,0,0,0,,@djalex')
    expect(assWithWatermark).toContain('&H00FC84C0')
  })
})
