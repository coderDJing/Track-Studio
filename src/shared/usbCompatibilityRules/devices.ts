import type { Device } from './types'

/** Snapshot checked 2026-12-26. All links are for attribution, never fetched by the scanner. */
const faq = 'https://rekordbox.com/en/support/faq/v7/'
const manuals = 'https://downloads.support.alphatheta.com/manuals/'
const pioneer = 'https://www.pioneerdj.com/en/'
const forums = 'https://forums.pioneerdj.com/hc/en-us/'
const legacy = 'https://rekordbox.com/en/support/usb-export/'
const one = 'https://rekordbox.com/en/support/faq/onelibrary-7/#faq-q700038'

export const sources = {
  audio: faq + '#faq-q700035',
  exFat: faq + '#faq-q700010',
  drive:
    'https://cdn.rekordbox.com/files/20260318114024/OneLibrary-Compatible-USB-Device-Export_en.pdf#page=6',
  cdj330: pioneer + 'news/2026/cdj-3000-firmware-ver330-important-notice/',
  xzFlac:
    'https://downloads.support.alphatheta.com/firmwares/all-in-one-dj-systems/XDJ-XZ/XDJ-XZ-Firmware-Change-History-ver126-en.pdf#page=2',
  rxFirmware:
    'https://downloads.support.alphatheta.com/firmwares/all-in-one-dj-systems/XDJ-RX/XDJ-RX-Firmware-Change-History-Ver221-en.pdf#page=2',
  r1Library: 'https://cdn.rekordbox.com/files/20231201105226/rekordbox6.8.0_manual_EN.pdf#page=207',
  // Support discussions are review thresholds only. They are not universal hardware limits.
  lists: forums + 'community/posts/26804777626009-REKORBOX-1000-playlists-folders-problem',
  r1Count: forums + 'community/posts/204144365--CLOSED-Xdj-R1-10k-track-limit'
}

const players = pioneer + 'product/dj-players-turntables/'
const systems = pioneer + 'product/all-in-one-dj-systems/'
const aiManuals = manuals + 'all-in-one-dj-systems/'
const overview = 'Product_overview/Product_overview.htm'
const folders = { depth: 8, filesPerFolder: 10_000 }

// Each tier corresponds to a row group in the official file-format FAQ.
// A supported codec does not imply that all its containers or sample rates work.
const classic = { maxLosslessRate: 48000, flac: false, alac: false } as const
const flacOnly = { ...classic, flac: true } as const
const lossless = { ...flacOnly, alac: true } as const
const hires = { ...lossless, maxLosslessRate: 96000 } as const

type Details = Pick<Device, 'compressed' | 'physicalLimit'>
function model(
  name: string,
  library: Device['library'],
  audio: Pick<Device, 'maxLosslessRate' | 'flac' | 'alac'>,
  exFat: boolean,
  hotCueCount: number | undefined,
  manual: string,
  details: Details
): Device {
  const source = library === 'oneLibrary' ? one : name === 'XDJ-R1' ? sources.r1Library : legacy
  return { id: name, name, library, source, manual, ...audio, exFat, hotCueCount, ...details }
}

const current = { compressed: '44/48', physicalLimit: folders } as const
const nexus = { compressed: 'mpeg1+2', physicalLimit: folders } as const
const system = { compressed: '32/44/48', physicalLimit: folders } as const
// A total device file count, not the per-folder display ceiling on later players.
const compact = { compressed: '32/44/48', physicalLimit: { depth: 8, totalFiles: 10_000 } } as const

/** Models in the official USB Export table plus the original CDJ-2000 and CDJ-900. */
export const devices: Device[] = [
  model(
    'CDJ-3000X',
    'oneLibrary',
    hires,
    true,
    8,
    manuals + 'dj-players/CDJ-3000X/html/en/000_CDJ-3000X_IM_01_EN_DRI1956-A_en/' + overview,
    current
  ),
  model(
    'CDJ-3000',
    'deviceLibrary',
    hires,
    true,
    8,
    pioneer + 'news/2020/cdj-3000-professional-dj-multi-player/',
    current
  ),
  model('CDJ-TOUR1', 'deviceLibrary', hires, false, 8, players + 'cdj-tour1/', nexus),
  model(
    'CDJ-2000NXS2',
    'deviceLibrary',
    hires,
    false,
    8,
    forums + 'articles/207280606-Pioneer-DJ-Announces-the-New-CDJ-2000NXS2-and-DJM-900NXS2',
    nexus
  ),
  model(
    'CDJ-2000NXS',
    'deviceLibrary',
    classic,
    false,
    3,
    manuals + 'CDJ_2000NXS_DRI1052_manual.pdf#page=7',
    nexus
  ),
  model(
    'CDJ-2000',
    'deviceLibrary',
    classic,
    false,
    3,
    manuals + 'CDJ_2000_DRB1475_manual.pdf#page=7',
    { compressed: 'early', physicalLimit: folders }
  ),
  model(
    'CDJ-1500X',
    'oneLibrary',
    lossless,
    true,
    8,
    manuals + 'dj-players/CDJ-1500X/html/zh-cn/000_CDJ-1500X_IM_10_ZHCN/产品概述/产品概述.htm',
    current
  ),
  model(
    'CDJ-900NXS',
    'deviceLibrary',
    classic,
    false,
    0,
    manuals + 'CDJ_900NXS_DRI1168_manual.pdf#page=6',
    nexus
  ),
  model('CDJ-900', 'deviceLibrary', classic, false, 0, players + 'cdj-900/', {
    compressed: 'early',
    physicalLimit: folders
  }),
  model('CDJ-850', 'deviceLibrary', classic, false, 0, players + 'cdj-850-k/', compact),
  model('CDJ-350', 'deviceLibrary', classic, false, 0, players + 'cdj-350/', compact),
  model(
    'XDJ-1000MK2',
    'deviceLibrary',
    lossless,
    false,
    8,
    pioneer + 'news/2016/xdj1000mk2-digital-dj-player-for-rekordbox/',
    nexus
  ),
  model('XDJ-1000', 'deviceLibrary', classic, false, 3, players + 'xdj-1000/', nexus),
  model('XDJ-700', 'deviceLibrary', classic, false, 3, players + 'xdj-700/', nexus),
  model(
    'XDJ-AZ',
    'oneLibrary',
    hires,
    true,
    8,
    aiManuals + 'XDJ-AZ/html/en/000COV_en/' + overview,
    current
  ),
  model(
    'XDJ-AN',
    'oneLibrary',
    lossless,
    true,
    8,
    aiManuals + 'XDJ-AN/html/en/000_EP169_en/' + overview,
    current
  ),
  model('XDJ-XZ', 'deviceLibrary', flacOnly, true, 8, systems + 'xdj-xz/', system),
  model('XDJ-RX3', 'deviceLibrary', flacOnly, true, 8, systems + 'xdj-rx3/', system),
  model('XDJ-RX2', 'deviceLibrary', classic, false, 8, systems + 'xdj-rx2/', system),
  model('XDJ-RX', 'deviceLibrary', classic, false, 4, systems + 'xdj-rx/', compact),
  // The RR has two banks on four pads. Count slots, not physical buttons.
  model('XDJ-RR', 'deviceLibrary', classic, false, 8, systems + 'xdj-rr/', system),
  model('XDJ-R1', 'unknown', classic, false, 3, systems + 'xdj-r1/', {
    compressed: 'r1',
    physicalLimit: compact.physicalLimit
  }),
  model('OPUS-QUAD', 'oneLibrary', hires, true, 8, systems + 'opus-quad/', current),
  model(
    'OMNIS-DUO',
    'oneLibrary',
    lossless,
    true,
    8,
    aiManuals + 'OMNIS-DUO/OMNIS_DUO_DRI1882B_manual.pdf#page=14',
    current
  )
]
