export const SUPPORTED_AUDIO_FORMATS = [
  'mp3',
  'wav',
  'flac',
  'aif',
  'aiff',
  'ogg',
  'opus',
  'aac',
  'm4a',
  'mp4',
  'wma',
  'ac3',
  'dts',
  'mka',
  'webm',
  'ape',
  'tak',
  'tta',
  'wv'
] as const

// 文件搬移、引用维护和清理需要覆盖曲库中已有的格式，即使显示设置已隐藏它们。
export function libraryAudioFileExtensions(configured: readonly string[] = []): string[] {
  const extensions = new Set(SUPPORTED_AUDIO_FORMATS.map((format) => `.${format}`))
  for (const value of configured) {
    const ext = value.trim().toLowerCase()
    if (ext) extensions.add(ext.startsWith('.') ? ext : `.${ext}`)
  }
  return [...extensions]
}

export type SupportedAudioFormat = (typeof SUPPORTED_AUDIO_FORMATS)[number]

export const isWavAudioFile = (filePath: string): boolean => /\.wav$/i.test(filePath)

export const TARGET_ENCODERS: Record<SupportedAudioFormat, string> = {
  mp3: 'libmp3lame',
  wav: 'pcm_s16le',
  flac: 'flac',
  aif: 'pcm_s16be',
  aiff: 'pcm_s16be',
  ogg: 'libvorbis',
  opus: 'libopus',
  aac: 'aac',
  m4a: 'aac',
  mp4: 'aac',
  wma: 'wmav2',
  ac3: 'ac3',
  dts: 'dca',
  mka: 'flac',
  webm: 'libopus',
  ape: 'ape',
  tak: 'tak',
  tta: 'tta',
  wv: 'wavpack'
}
