export const mixtapeWavCodecs = {
  16: 'pcm_s16le',
  24: 'pcm_s24le',
  32: 'pcm_f32le'
} as const

export type MixtapeWavDepth = keyof typeof mixtapeWavCodecs
