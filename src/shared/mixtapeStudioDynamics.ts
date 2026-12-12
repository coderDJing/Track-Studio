import type { MixtapeStudioMaster, TrackChannel } from './mixtapeStudioMaster'
import { MixtapeStudioLimiter } from './mixtapeStudioLimiter'

// Balance attenuates the opposite side of a stereo recording without folding
// either side to mono. Smooth every live fader move over a few milliseconds.
export class StudioChannelDynamics {
  private readonly smoothing: number
  private readonly attack: number
  private readonly release: number
  private targetL = 1
  private targetR = 1
  private gainL = 1
  private gainR = 1
  private amount = 0
  private targetAmount = 0
  reduction = 0
  left = 0
  right = 0
  constructor(rate: number, channel: TrackChannel) {
    this.smoothing = 1 - Math.exp(-1 / (rate * 0.005))
    this.attack = 1 - Math.exp(-1 / (rate * 0.012))
    this.release = 1 - Math.exp(-1 / (rate * 0.16))
    this.set(channel)
    this.gainL = this.targetL
    this.gainR = this.targetR
    this.amount = this.targetAmount
  }
  set({ gain, compression, balance }: TrackChannel) {
    const scale = 10 ** (gain / 20)
    this.targetL = scale * (1 - Math.max(0, balance) / 100)
    this.targetR = scale * (1 + Math.min(0, balance) / 100)
    this.targetAmount = compression / 100
  }
  process(l: number, r: number) {
    this.gainL += (this.targetL - this.gainL) * this.smoothing
    this.gainR += (this.targetR - this.gainR) * this.smoothing
    this.amount += (this.targetAmount - this.amount) * this.smoothing
    let gain = 1
    if (this.amount > 1e-6 || this.reduction > 1e-6) {
      // One-knob compression: 1:1 to 6:1, threshold -10 to -34 dB.
      const level = 20 * Math.log10(Math.max(1e-9, Math.abs(l), Math.abs(r)))
      const over = Math.max(0, level + 10 + 24 * this.amount)
      const target = over * (1 - 1 / (1 + this.amount * 5))
      this.reduction +=
        (target - this.reduction) * (target > this.reduction ? this.attack : this.release)
      gain = 10 ** ((6 * this.amount - this.reduction) / 20)
    }
    this.left = l * gain * this.gainL
    this.right = r * gain * this.gainR
  }
}

// One gain envelope for both channels preserves the stereo image. The optional
// limiter is last, so it also catches peaks introduced by make-up gain.
export class StudioDynamics {
  private readonly limiter?: MixtapeStudioLimiter
  readonly latency: number
  private readonly attack: number
  private readonly release: number
  private readonly slope: number
  private readonly threshold: number
  private readonly makeup: number
  reduction = 0
  left = 0
  right = 0
  private readonly boost: number
  get limiting() {
    return this.limiter?.reduction ?? 0
  }
  constructor(
    rate: number,
    controls: Pick<MixtapeStudioMaster, 'limiter' | 'limitGain' | 'ceiling' | 'compressor'>,
    masterGainDb = 0
  ) {
    const settings = controls.compressor
    this.boost = 10 ** ((masterGainDb + (controls.limiter ? (controls.limitGain ?? 0) : 0)) / 20)
    if (controls.limiter) this.limiter = new MixtapeStudioLimiter(rate, controls.ceiling)
    this.latency = this.limiter?.latency ?? 0
    this.attack = settings ? 1 - Math.exp(-1000 / (settings.attack * rate)) : 0
    this.release = settings ? 1 - Math.exp(-1000 / (settings.release * rate)) : 0
    this.threshold = settings?.threshold ?? 0
    this.slope = settings?.enabled ? 1 - 1 / settings.ratio : 0
    this.makeup = settings?.enabled ? settings.makeup : 0
  }

  process(left: number, right: number) {
    if (this.slope || this.makeup) {
      const level = 20 * Math.log10(Math.max(1e-9, Math.abs(left), Math.abs(right)))
      const above = level - this.threshold
      // 6 dB soft knee.
      const over = above <= -3 ? 0 : above >= 3 ? above : (above + 3) ** 2 / 12
      const target = over * this.slope
      this.reduction +=
        (target - this.reduction) * (target > this.reduction ? this.attack : this.release)
      const gain = 10 ** ((this.makeup - this.reduction) / 20)
      left *= gain
      right *= gain
    }
    if (this.limiter) {
      this.limiter.process(left * this.boost, right * this.boost)
      this.left = this.limiter.left
      this.right = this.limiter.right
    } else {
      this.left = left * this.boost
      this.right = right * this.boost
    }
  }
  processInterleaved(samples: Float32Array) {
    for (let i = 0; i < samples.length; i += 2) {
      this.process(samples[i], samples[i + 1])
      samples[i] = this.left
      samples[i + 1] = this.right
    }
  }
}
