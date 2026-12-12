// ClubCraft lookahead limiter, crates/engine/src/dsp.rs at 9afec47.
// Copyright (c) 2026 The ClubCraft contributors. MIT license, see THIRD_PARTY_NOTICES.md.

export const STUDIO_LIMITER_CEILING_DB = -0.3

function intervalPeak(xm1: number, x0: number, x1: number, x2: number) {
  const c1 = 0.5 * (x1 - xm1)
  const c2 = xm1 - 2.5 * x0 + 2 * x1 - 0.5 * x2
  const c3 = 0.5 * (x2 - xm1) + 1.5 * (x0 - x1)
  return Math.max(
    Math.abs(((c3 * 0.25 + c2) * 0.25 + c1) * 0.25 + x0),
    Math.abs(((c3 * 0.5 + c2) * 0.5 + c1) * 0.5 + x0),
    Math.abs(((c3 * 0.75 + c2) * 0.75 + c1) * 0.75 + x0)
  )
}

export class MixtapeStudioLimiter {
  readonly latency: number
  private readonly look: number
  private readonly delayLeft: Float32Array
  private readonly delayRight: Float32Array
  private readonly holds: Float32Array
  private readonly minimumValues: Float32Array
  private readonly minimumFrames: Float64Array
  private readonly release: number
  private holdSum: number
  private gain = 1
  private frame = 0
  private position = 0
  private head = 0
  private count = 0
  private left0 = 0
  private left1 = 0
  private left2 = 0
  private right0 = 0
  private right1 = 0
  private right2 = 0
  private leftPeak = 0
  private rightPeak = 0
  left = 0
  right = 0

  private readonly ceiling: number
  private readonly detectionCeiling: number
  get reduction() {
    return -20 * Math.log10(Math.max(1e-9, this.gain))
  }
  constructor(sampleRate: number, ceilingDb = STUDIO_LIMITER_CEILING_DB) {
    this.ceiling = 10 ** (ceilingDb / 20)
    this.detectionCeiling = this.ceiling * 0.985
    this.look = Math.max(8, Math.floor(sampleRate * 0.0015))
    this.latency = this.look + 1
    this.delayLeft = new Float32Array(this.look)
    this.delayRight = new Float32Array(this.look)
    this.holds = new Float32Array(this.look).fill(1)
    this.minimumValues = new Float32Array(this.look)
    this.minimumFrames = new Float64Array(this.look)
    this.holdSum = this.look
    this.release = 1 - Math.exp(-1 / (0.08 * sampleRate))
  }

  process(left: number, right: number) {
    const look = this.look
    const position = this.position
    const nextLeftPeak = intervalPeak(this.left0, this.left1, this.left2, left)
    const nextRightPeak = intervalPeak(this.right0, this.right1, this.right2, right)
    const peak = Math.max(
      Math.abs(this.left1),
      Math.abs(this.right1),
      nextLeftPeak,
      nextRightPeak,
      this.leftPeak,
      this.rightPeak
    )
    this.leftPeak = nextLeftPeak
    this.rightPeak = nextRightPeak
    this.delayLeft[position] = this.left1
    this.delayRight[position] = this.right1
    this.left0 = this.left1
    this.left1 = this.left2
    this.left2 = left
    this.right0 = this.right1
    this.right1 = this.right2
    this.right2 = right

    // Monotonic queue yields the same sliding minimum as the upstream window scan.
    const required = Math.fround(peak > this.detectionCeiling ? this.detectionCeiling / peak : 1)
    if (this.count && this.minimumFrames[this.head] <= this.frame - look) {
      this.head = (this.head + 1) % look
      this.count--
    }
    while (this.count && this.minimumValues[(this.head + this.count - 1) % look] >= required) {
      this.count--
    }
    const index = (this.head + this.count) % look
    this.minimumValues[index] = required
    this.minimumFrames[index] = this.frame++
    this.count++

    const minimum = this.minimumValues[this.head]
    this.holdSum += minimum - this.holds[position]
    this.holds[position] = minimum
    const target = Math.min(1, this.holdSum / look)
    this.gain = target < this.gain ? target : this.gain + (target - this.gain) * this.release
    this.position = (position + 1) % look
    this.left = Math.max(
      -this.ceiling,
      Math.min(this.ceiling, this.delayLeft[this.position] * this.gain)
    )
    this.right = Math.max(
      -this.ceiling,
      Math.min(this.ceiling, this.delayRight[this.position] * this.gain)
    )
  }

  processInterleaved(stereo: Float32Array) {
    for (let i = 0; i < stereo.length; i += 2) {
      this.process(stereo[i], stereo[i + 1])
      stereo[i] = this.left
      stereo[i + 1] = this.right
    }
  }
}
