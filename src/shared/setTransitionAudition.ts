export const SET_TRANSITION_RATE = 44100
export const SET_TRANSITION_CHANNELS = 2
export const SET_TRANSITION_CLIP_SECONDS = 8
export const SET_TRANSITION_OVERLAP_SECONDS = 4

/** Interleaved stereo, with the actual sample count for short files. */
export type SetTransitionClips = {
  outgoing: Float32Array
  incoming: Float32Array
}
