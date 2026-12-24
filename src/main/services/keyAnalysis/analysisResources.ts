import { availableParallelism, freemem } from 'node:os'
import { SMOOTH_ANALYSIS_LIMIT } from '../../../shared/analysisConcurrencyMode'

const GIB = 1024 ** 3
const DEVICE_SAMPLE_MAX_AGE_MS = 30_000

export const getAnalysisWorkerCapacity = () =>
  Math.max(SMOOTH_ANALYSIS_LIMIT, availableParallelism())

// Normal / Dynamic 纯网格实测每路约占 1.0–1.2 GiB RAM 和 0.5–0.6 GiB 显存。
// 只给新任务预留空间。已有任务完成一轮后才将其占用计入可复用额度，
// 避免模型还没加载时按同一份空闲内存反复扩容。
const memoryCapacity = (
  free: number,
  reserve: number,
  cost: number,
  active: number,
  warm: boolean
) => {
  if (free < reserve) return 1
  return Math.max(1, active, (warm ? active : 0) + Math.floor((free - reserve) / cost))
}

type DeviceSample = { device: string; freeBytes?: number; totalBytes?: number }

const parseDeviceSample = (value: unknown): DeviceSample | undefined => {
  if (
    !value ||
    typeof value !== 'object' ||
    !('device' in value) ||
    typeof value.device !== 'string'
  )
    return
  const { device } = value
  if (!('freeBytes' in value) || !('totalBytes' in value)) return { device }
  const { freeBytes, totalBytes } = value
  if (
    typeof freeBytes !== 'number' ||
    !Number.isFinite(freeBytes) ||
    freeBytes < 0 ||
    typeof totalBytes !== 'number' ||
    !Number.isFinite(totalBytes) ||
    totalBytes <= 0 ||
    freeBytes > totalBytes
  )
    return
  return { device, freeBytes, totalBytes }
}

// 比较相同并发下整批的实际完成速度。换档后的第一轮含模型加载和旧任务，
// 不计入测速。统计实际完成计算的手动任务（含 Dynamic 未能定网格），跳过缓存命中。
class ThroughputSearch {
  private best?: { workers: number; rate: number }
  private requested?: number
  private rejected?: number
  private workers = 0
  private completed = 0
  private startedAt = 0
  private nextProbeAt = 0

  get warm() {
    return this.workers > 0 && this.completed >= this.workers
  }

  select(capacity: number, demand: number, cpu: number) {
    // 小批次直接并行。长队列从随机器规模增长的起点开始试探。
    const initial = Math.max(4, Math.ceil(Math.sqrt(cpu)))
    this.requested ??= demand <= initial * 2 ? Math.max(initial, demand) : initial
    const target = this.requested
    const workers = Math.min(target, capacity, demand)
    if (this.workers !== workers) {
      // 只够扩一部分时先把这一档测完，不能刚加载完模型就再加一批。
      if (this.best && workers > this.workers) this.requested = workers
      if (capacity < this.workers && capacity < target) {
        // 资源压力改变了运行条件，释放后重新测，不沿用原来的最优速度。
        this.best = undefined
        this.rejected = undefined
        this.nextProbeAt = 0
      }
      this.workers = workers
      this.completed = 0
    }
    return workers
  }

  recordCompletion() {
    const now = Date.now()
    const workers = this.workers
    if (!workers || now < this.nextProbeAt) return
    this.completed++
    if (this.completed === workers) this.startedAt = now
    const measured = this.completed - workers
    if (measured < Math.max(workers, 4) || now <= this.startedAt) return
    const rate = measured / (now - this.startedAt)
    this.startedAt = now
    this.completed = workers
    if (!this.best || this.best.workers === workers || rate > this.best.rate) {
      this.best = { workers, rate }
    } else {
      this.rejected = workers
    }
    const best = this.best.workers
    // 成功则大步加量，遇到瓶颈再在最快档和较慢档之间细找。
    const next = this.rejected ? Math.floor((best + this.rejected) / 2) : Math.ceil(best * 1.6)
    this.requested = next
    if (next === best) {
      // 其他应用负载和曲目长度都会变化，长批次定期重测。
      this.nextProbeAt = now + 60_000
      this.best = undefined
      this.rejected = undefined
    }
  }
}

export class AnalysisResourceBudget {
  private workers = 0
  private grids = 0
  private sample?: DeviceSample
  private sampledAt = 0
  private speed = new ThroughputSearch()

  recordCompletion() {
    this.speed.recordCompletion()
  }

  recordDeviceMemory(value: unknown) {
    this.sample = parseDeviceSample(value)
    this.sampledAt = Date.now()
  }

  private gridCapacity(cpu: number) {
    const sample = this.sample
    // 由首个模型报告实际设备。旧批次的显存余量不能作为扩容依据。
    if (!sample || Date.now() - this.sampledAt >= DEVICE_SAMPLE_MAX_AGE_MS) return 1
    if (sample.device === 'cpu') return cpu
    // 部分 DirectML / XPU 运行时没有设备级可用显存计数器。
    if (sample.freeBytes === undefined) return 2
    return memoryCapacity(sample.freeBytes / GIB, 0.5, 0.65, this.grids, this.speed.warm)
  }

  resolve(cpuOnlyTracks: number, gridTracks: number) {
    const cpu = availableParallelism()
    if (!gridTracks) this.sample = undefined
    const gridLimit = gridTracks ? this.gridCapacity(cpu) : 1
    const ramLimit = memoryCapacity(
      freemem() / GIB,
      1,
      gridTracks ? 1.25 : 0.5,
      this.workers,
      this.speed.warm
    )
    const capacity = Math.min(cpu, ramLimit, cpuOnlyTracks + Math.min(gridTracks, gridLimit))
    this.workers = this.speed.select(capacity, cpuOnlyTracks + gridTracks, cpu)
    this.grids = Math.min(this.workers, gridLimit)
    return { workers: this.workers, grids: this.grids }
  }
}
