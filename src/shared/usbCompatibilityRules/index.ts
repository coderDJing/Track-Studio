import { sources } from './devices'
import type { AudioFacts, Device, DriveFacts, RuleIssue, RuleLanguage } from './types'

export { devices } from './devices'
export type { AudioFacts, Device, DriveFacts, RuleIssue, RuleLanguage } from './types'

function firmwareParts(text: string) {
  // Firmware revisions use two digits after the decimal point. "1.1" is ambiguous.
  const match = text.trim().match(/^v?(\d{1,3})\.(\d{2})(?:\.(\d{1,3}))?$/i)
  return match ? Number(match[1]) * 100 + Number(match[2]) : undefined
}

export function validFirmware(value: string): boolean {
  return !value.trim() || firmwareParts(value) !== undefined
}

function fileSystemName(name: string) {
  const normalized = name
    .trim()
    .replace(/[\s_-]/g, '')
    .toUpperCase()
  if (['HFS', 'HFS+', 'HFSPLUS', 'MACOSEXTENDED', 'MACOSEXTENDED(JOURNALED)'].includes(normalized))
    return 'HFS+'
  if (['MSDOSFAT32', 'FAT32'].includes(normalized)) return 'FAT32'
  if (['MSDOSFAT16', 'FAT16'].includes(normalized)) return 'FAT16'
  return normalized
}

export function checkDrive(
  device: Device,
  info: DriveFacts,
  firmware: string,
  lang: RuleLanguage
): RuleIssue[] {
  const issues: RuleIssue[] = []
  const zh = lang === 'zh'
  const fs = fileSystemName(info.fileSystem)
  if (fs === 'EXFAT') {
    if (!device.exFat)
      issues.push({
        category: 'filesystem',
        severity: 'blocked',
        source: sources.exFat,
        message: zh
          ? '此设备不支持 exFAT 格式的 U 盘'
          : 'This player does not support exFAT USB drives'
      })
  } else if (fs === 'HFS+' && device.id === 'XDJ-RX') {
    const ver = firmwareParts(firmware)
    if (ver === undefined || ver < 130)
      issues.push({
        category: 'firmware',
        severity: ver === undefined ? 'unknown' : 'blocked',
        source: sources.rxFirmware,
        message: zh ? '读取 HFS+ 需要固件 1.30 或更高版本' : 'HFS+ requires firmware 1.30 or later'
      })
  } else if (
    ['APFS', 'NTFS', 'REFS', 'EXT2', 'EXT3', 'EXT4'].includes(fs) ||
    (device.id === 'XDJ-R1' && fs === 'HFS+')
  ) {
    issues.push({
      category: 'filesystem',
      severity: 'blocked',
      source: fs === 'HFS+' ? device.manual : sources.drive,
      message: zh ? `此设备不支持 ${fs} 文件系统` : `The ${fs} file system is not supported`
    })
  } else if (!['FAT16', 'FAT32', 'HFS+'].includes(fs)) {
    issues.push({
      category: 'filesystem',
      severity: 'unknown',
      source: device.manual,
      message: zh
        ? `无法确认 U 盘文件系统兼容性（${info.fileSystem || '未知'}）`
        : `USB file system compatibility is unverified (${info.fileSystem || 'unknown'})`
    })
  }

  const library = device.library
  if (device.id === 'CDJ-3000' && firmwareParts(firmware) === 330) {
    issues.push({
      category: 'firmware',
      severity: 'unknown',
      source: sources.cdj330,
      message: zh
        ? '固件 3.30 已撤回，部分曲库的歌单可能不显示。请在设备上核对'
        : 'Firmware 3.30 was withdrawn. Verify playlist visibility on the player'
    })
  } else if (library === 'unknown') {
    issues.push({
      category: 'library',
      severity: 'unknown',
      source: device.source,
      message: zh
        ? '无法确认此盘是否包含设备专用的旧版曲库'
        : 'The player-specific legacy library could not be verified'
    })
  } else if (library === 'either' ? !info.libraries.length : !info.libraries.includes(library)) {
    const name =
      library === 'deviceLibrary'
        ? 'Device Library'
        : library === 'oneLibrary'
          ? 'OneLibrary'
          : 'rekordbox'
    issues.push({
      category: 'library',
      severity: 'blocked',
      source: device.source,
      message: zh
        ? `未检测到可读取的 ${name}，设备无法浏览对应的 rekordbox 歌单`
        : `No readable ${name} found. This player cannot browse its rekordbox playlists`
    })
  }

  // Folder limits are independent of playlist size. Do not report the whole USB
  // as unplayable if just the deepest entries exceed the documented hierarchy.
  const physical = device.physicalLimit
  if (info.maxFolderDepth > (physical?.depth ?? 8)) {
    issues.push({
      category: 'limits',
      severity: physical ? 'limited' : 'unknown',
      source: device.manual,
      message: physical
        ? zh
          ? `音频目录深达 ${info.maxFolderDepth} 层，超过 ${physical.depth} 层的曲目可能无法播放`
          : `Audio folders reach ${info.maxFolderDepth} levels. Files below level ${physical.depth} may not play`
        : zh
          ? `音频目录深达 ${info.maxFolderDepth} 层，请核对设备目录深度限制`
          : `Verify support for ${info.maxFolderDepth} audio folder levels`
    })
  }
  if (
    !physical?.totalFiles &&
    (info.maxFilesInFolder ?? 0) > (physical?.filesPerFolder ?? 10_000)
  ) {
    issues.push({
      category: 'limits',
      severity: physical?.filesPerFolder ? 'limited' : 'unknown',
      source: device.manual,
      message: physical?.filesPerFolder
        ? zh
          ? `单个目录内超过 ${physical.filesPerFolder} 首歌，部分文件可能无法显示`
          : `A folder exceeds ${physical.filesPerFolder} files. Some entries may be hidden`
        : zh
          ? `单个目录内有 ${info.maxFilesInFolder} 首歌，请核对目录显示限制`
          : `Verify support for a folder with ${info.maxFilesInFolder} files`
    })
  }
  if (physical?.totalFiles && info.trackCount > physical.totalFiles) {
    issues.push({
      category: 'limits',
      severity: device.id === 'XDJ-R1' ? 'unknown' : 'limited',
      source: device.id === 'XDJ-R1' ? sources.r1Count : device.manual,
      message: zh
        ? `曲库有 ${info.trackCount} 首歌，超过手册所列的 ${physical.totalFiles} 首。请检查读取速度与完整性`
        : `${info.trackCount} tracks exceed the documented ${physical.totalFiles} files. Verify speed and visibility`
    })
  }
  const rx = device.id === 'XDJ-RX'
  if (rx && info.maxPlaylistSize > 1000) {
    const ver = firmwareParts(firmware)
    if (info.maxPlaylistSize > 10_000) {
      issues.push({
        category: 'limits',
        severity: 'limited',
        source: sources.rxFirmware,
        message: zh
          ? '歌单超过 10000 首，设备可能无法完整显示'
          : 'A playlist exceeds the 10,000-track display limit'
      })
    } else if (ver === undefined || ver < 170) {
      issues.push({
        category: 'firmware',
        severity: ver === undefined ? 'unknown' : 'limited',
        source: sources.rxFirmware,
        message: zh
          ? '歌单超过 1000 首，固件 1.70 起可显示最多 10000 首'
          : 'Playlist over 1,000 tracks. Firmware 1.70 or later supports up to 10,000'
      })
    }
  }
  // No universal hard limit for every generation was documented. Flag unusually
  // large lists for review without declaring a track count, player or song invalid.
  if (info.playlistCount > 1_000 || (!rx && info.maxPlaylistSize > 10_000)) {
    const parts: string[] = []
    if (info.playlistCount > 1_000)
      parts.push(zh ? `${info.playlistCount} 个歌单` : `${info.playlistCount} playlists`)
    if (!rx && info.maxPlaylistSize > 10_000)
      parts.push(
        zh ? `最长歌单 ${info.maxPlaylistSize} 首` : `${info.maxPlaylistSize} tracks in a playlist`
      )
    issues.push({
      category: 'limits',
      severity: 'unknown',
      source: sources.lists,
      message: zh
        ? `${parts.join('，')}。此机型的歌单上限未确认，请在设备上检查是否完整`
        : `${parts.join(', ')}. Model-specific limits are unverified. Check for truncated lists on the player`
    })
  }
  return issues
}

const codecExtensions: Record<string, Record<string, string[]>> = {
  pcm: { wav: ['wav'], aiff: ['aiff', 'aif'] },
  mp3: { mp3: ['mp3'] },
  alac: { mp4: ['m4a'] },
  aac: { mp4: ['m4a', 'mp4'], adts: ['aac'] },
  flac: { flac: ['flac', 'fla'] }
}
const normal = [44100, 48000]
const lowMpeg1 = [32000, ...normal]
const lowMpeg2 = [16000, 22050, 24000]
const mpegRates = [...lowMpeg2, ...lowMpeg1]
const high = [...normal, 88200, 96000]

function sampleRates(device: Device, codec: string) {
  if (codec !== 'mp3' && codec !== 'aac') return device.maxLosslessRate === 96000 ? high : normal
  if (device.compressed === '44/48') return normal
  if (device.compressed === '32/44/48' || (device.compressed === 'r1' && codec === 'aac'))
    return lowMpeg1
  return mpegRates
}

function minimumBitrate(device: Device, codec: string, mpeg2Layer3: boolean) {
  if (codec === 'aac') return 16
  if (!mpeg2Layer3 || device.compressed === 'r1') return 32
  return device.compressed === 'early' ? 16 : 8
}

export function checkTrack(
  device: Device,
  facts: AudioFacts,
  hotCueSlots: number[] | undefined,
  firmware: string,
  lang: RuleLanguage
): RuleIssue[] {
  const issues: RuleIssue[] = []
  const zh = lang === 'zh'
  const { codec, container, extension, sampleRate, bitrate, bitDepth, channels } = facts
  const audio = (severity: RuleIssue['severity'], message: string, source = device.manual) => {
    issues.push({ category: 'audio', severity, message, source })
  }

  const count = device.hotCueCount
  if (
    hotCueSlots === undefined ||
    hotCueSlots.some((slot) => !Number.isInteger(slot) || slot < 0) ||
    (hotCueSlots.length && count === undefined)
  ) {
    issues.push({
      category: 'cue',
      severity: 'unknown',
      source: device.manual,
      message: zh ? '无法确认 Hot Cue 槽位是否兼容' : 'Hot Cue slot compatibility is unverified'
    })
  } else if (count !== undefined && hotCueSlots.some((slot) => slot >= count)) {
    issues.push({
      category: 'cue',
      severity: 'limited',
      source: device.manual,
      message: count
        ? zh
          ? `仅支持前 ${count} 个 Hot Cue 槽位，超出部分无法调用`
          : `Only the first ${count} Hot Cue slots can be triggered`
        : zh
          ? '此设备无法调用 Hot Cue'
          : 'This player cannot trigger Hot Cues'
    })
  }

  if (
    (!codec || codec === 'unknown') &&
    /^(ogg|matroska|webm|asf|dsf|dsdiff|wavpack|ape|musepack)$/i.test(container)
  ) {
    audio(
      'blocked',
      zh
        ? `此设备不支持 ${container.toUpperCase()} 封装`
        : `${container.toUpperCase()} is not a supported audio container`,
      sources.audio
    )
    return issues
  }
  if (!codec || codec === 'unknown') {
    audio(
      'unknown',
      zh
        ? '无法确认音频编码，不能仅凭扩展名判断'
        : 'Cannot identify the audio codec from the contents',
      sources.audio
    )
    return issues
  }
  const containers = Object.hasOwn(codecExtensions, codec) ? codecExtensions[codec] : undefined
  if (!containers || (codec === 'flac' && !device.flac) || (codec === 'alac' && !device.alac)) {
    const label = codec === 'float' ? (zh ? '浮点 PCM' : 'floating-point PCM') : codec.toUpperCase()
    audio(
      'blocked',
      zh ? `此设备不支持 ${label} 编码` : `${label} audio is not supported`,
      sources.audio
    )
    return issues
  }
  if (!Object.hasOwn(containers, container)) {
    audio(
      'unknown',
      zh
        ? `无法确认 ${codec.toUpperCase()} 与 ${container} 封装组合`
        : `Unverified ${codec.toUpperCase()} in ${container}`
    )
    return issues
  }
  const extensions = containers[container]
  if (!extensions.includes(extension)) {
    const expected = extensions.map((ext) => '.' + ext).join(' / ')
    audio(
      'blocked',
      zh
        ? `扩展名与 ${codec.toUpperCase()} 编码、${container.toUpperCase()} 封装不符，设备要求 ${expected}`
        : `Extension does not match ${codec.toUpperCase()} in ${container.toUpperCase()}. Expected ${expected}`
    )
  }

  if (device.id === 'XDJ-XZ' && codec === 'flac') {
    const ver = firmwareParts(firmware)
    if (ver === undefined || ver < 110)
      issues.push({
        category: 'firmware',
        severity: ver === undefined ? 'unknown' : 'blocked',
        source: sources.xzFlac,
        message: zh
          ? '播放 FLAC 需要固件 1.10 或更高版本'
          : 'FLAC playback requires firmware 1.10 or later'
      })
  }

  const missing: string[] = []
  const rates = sampleRates(device, codec)
  if (!sampleRate) missing.push(zh ? '采样率' : 'sample rate')
  else if (!rates.includes(sampleRate)) {
    const values = rates.map((rate) => rate / 1000).join(' / ')
    audio(
      'blocked',
      zh
        ? `采样率 ${sampleRate / 1000} kHz 不支持，可用 ${values} kHz`
        : `Unsupported sample rate ${sampleRate / 1000} kHz. Expected ${values} kHz`,
      sampleRate > 48000 ? sources.audio : device.manual
    )
  }

  if (codec === 'aac' || codec === 'mp3') {
    const mpeg2 = codec === 'mp3' && !!sampleRate && lowMpeg2.includes(sampleRate)
    const min = minimumBitrate(device, codec, mpeg2)
    const max = mpeg2 ? 160 : 320
    if (!bitrate) missing.push(zh ? '码率' : 'bitrate')
    else if (bitrate > max || (sampleRate && bitrate < min)) {
      audio(
        'blocked',
        zh
          ? `码率 ${bitrate} kbps 超出 ${min}–${max} kbps 的支持范围`
          : `Bitrate ${bitrate} kbps outside the ${min}–${max} kbps range`
      )
    }
    if (codec === 'aac') {
      if (!facts.aacProfile) missing.push(zh ? 'AAC 类型' : 'AAC profile')
      else if (!/^(?:AAC[ -]?)?LC$/i.test(facts.aacProfile)) {
        audio(
          'blocked',
          zh
            ? `仅支持 AAC LC，当前为 ${facts.aacProfile}`
            : `Expected AAC LC, found ${facts.aacProfile}`
        )
      }
    }
  } else if (!bitDepth) missing.push(zh ? '位深' : 'bit depth')
  else if (bitDepth !== 16 && bitDepth !== 24) {
    audio(
      'blocked',
      zh
        ? `不支持 ${bitDepth} 位音频，支持 16 位或 24 位`
        : `Unsupported ${bitDepth}-bit audio. Expected 16 or 24 bits`
    )
  }

  if (!channels) missing.push(zh ? '声道数' : 'channel count')
  else if (channels > 2)
    audio(
      'unknown',
      zh ? `未确认支持 ${channels} 声道音频` : `Support for ${channels}-channel audio is unverified`
    )
  if (missing.length)
    audio('unknown', zh ? `未读取到${missing.join('、')}` : `Missing ${missing.join(', ')}`)
  return issues
}
