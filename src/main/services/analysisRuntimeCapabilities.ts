import {
  usesCommonAnalysisRuntime,
  type AnalysisRuntimeFeature
} from '../../shared/analysisRuntimeFeatures'
import { buildStemProcessEnv, runProbeProcess } from './mixtapeStemSeparationShared'
import { log } from '../log'
import { resolveLoggedRuntimePath, truncateProbeLogText } from './mixtapeStemDeviceProbeResult'
import { resolveBundledFfmpegPath } from '../ffmpeg'
import { resolveBpmFixRuntime } from './bpmFixProcess'
import {
  fingerprintAnalysisRuntime,
  readAnalysisRuntimeReadiness,
  removeAnalysisRuntimeReadiness,
  writeAnalysisRuntimeReadiness,
  type AnalysisRuntimeReadinessCandidate,
  type AnalysisRuntimeReadinessFiles
} from './analysisRuntimeReadinessCache'

// Feature checks run in a managed Python subprocess and are reused across UI entry points.
const commonAnalysisRuntimeProbe = 'import beat_this.inference; import soxr'
const checks: Record<AnalysisRuntimeFeature, string> = {
  analysis: commonAnalysisRuntimeProbe,
  horizontal: commonAnalysisRuntimeProbe,
  stem: 'import torch; import torchaudio; import demucs',
  'bpm-fix': 'import beat_this.inference; import soxr; from librosa.beat import beat_track'
}
export const getAnalysisRuntimeFeatureProbeCode = (feature: AnalysisRuntimeFeature) =>
  checks[feature]

type AnalysisRuntimeCapability = {
  status: 'ready' | 'unusable' | 'inconclusive'
  error: string
}

const cache = new Map<string, { expiresAt: number; result: Promise<AnalysisRuntimeCapability> }>()
let cacheGeneration = 0

export const clearAnalysisRuntimeCapabilityCache = () => {
  cacheGeneration += 1
  cache.clear()
  removeAnalysisRuntimeReadiness()
}

export const ANALYSIS_RUNTIME_FEATURE_PROBE_TIMEOUT_MS = 60_000
export const ANALYSIS_RUNTIME_FEATURE_PROBE_CACHE_TTL_MS = 60_000
const ANALYSIS_RUNTIME_COMMON_PROBE_CACHE_TTL_MS = 10 * 60_000

const capabilityKey = (feature: AnalysisRuntimeFeature, pythonPath: string, runtimeDir: string) =>
  JSON.stringify([pythonPath, runtimeDir, checks[feature]])

export const hasCachedAnalysisRuntimeFeatureSupport = (
  feature: AnalysisRuntimeFeature,
  pythonPath: string,
  runtimeDir: string
): boolean => {
  const expiresAt = cache.get(capabilityKey(feature, pythonPath, runtimeDir))?.expiresAt ?? 0
  return expiresAt !== Infinity && expiresAt > Date.now()
}

export const restoreVerifiedAnalysisRuntime = async <T extends AnalysisRuntimeReadinessCandidate>(
  candidates: readonly T[]
): Promise<T | undefined> => {
  const generation = cacheGeneration
  const record = readAnalysisRuntimeReadiness()
  if (!record) return
  const candidate = candidates.find(
    ({ runtimeDir, pythonPath }) =>
      runtimeDir === record.runtimeDir && pythonPath === record.pythonPath
  )
  if (!candidate) return
  const env = buildStemProcessEnv(candidate.runtimeDir, resolveBundledFfmpegPath())
  const fingerprint = await fingerprintAnalysisRuntime(candidate, commonAnalysisRuntimeProbe, env)
  if (fingerprint !== record.fingerprint || generation !== cacheGeneration) return

  const key = capabilityKey('analysis', candidate.pythonPath, candidate.runtimeDir)
  if ((cache.get(key)?.expiresAt ?? 0) <= Date.now()) {
    cache.set(key, {
      expiresAt: Date.now() + ANALYSIS_RUNTIME_COMMON_PROBE_CACHE_TTL_MS,
      result: Promise.resolve({ status: 'ready', error: '' })
    })
  }
  return candidate
}

const runFeatureProbe = async (
  feature: AnalysisRuntimeFeature,
  pythonPath: string,
  runtimeDir: string,
  readinessFiles?: AnalysisRuntimeReadinessFiles
): Promise<AnalysisRuntimeCapability> => {
  const generation = cacheGeneration
  const code = checks[feature]
  const env = buildStemProcessEnv(runtimeDir, resolveBundledFfmpegPath())
  const candidate =
    readinessFiles && usesCommonAnalysisRuntime(feature)
      ? { ...readinessFiles, pythonPath, runtimeDir }
      : null
  const fingerprint = candidate ? await fingerprintAnalysisRuntime(candidate, code, env) : null
  const startedAt = Date.now()
  const probe = await runProbeProcess({
    command: pythonPath,
    args: ['-c', code],
    env,
    timeoutMs: ANALYSIS_RUNTIME_FEATURE_PROBE_TIMEOUT_MS,
    maxStdoutLen: 1000,
    maxStderrLen: 4000
  })
  if (!probe.timedOut && probe.status === 0) {
    if (candidate && fingerprint) {
      const currentFingerprint = await fingerprintAnalysisRuntime(candidate, code, env)
      if (currentFingerprint !== fingerprint || generation !== cacheGeneration) {
        return { status: 'inconclusive', error: 'runtime changed during probe' }
      }
      writeAnalysisRuntimeReadiness(candidate, fingerprint)
    }
    return { status: 'ready', error: '' }
  }
  const error = truncateProbeLogText(probe.error || probe.stderr || probe.stdout, 400)
  log.error('[analysis-runtime-probe]', {
    event: 'feature-probe',
    feature,
    pythonPath: resolveLoggedRuntimePath(pythonPath),
    elapsedMs: Date.now() - startedAt,
    exit: probe.status,
    timedOut: probe.timedOut,
    ...(error ? { error } : {})
  })
  return {
    status: probe.timedOut || probe.status === null ? 'inconclusive' : 'unusable',
    error: error || (probe.timedOut ? 'runtime probe timed out' : '')
  }
}

export const probeAnalysisRuntimeFeature = (
  feature: AnalysisRuntimeFeature,
  pythonPath: string,
  runtimeDir: string,
  readinessFiles?: AnalysisRuntimeReadinessFiles
): Promise<AnalysisRuntimeCapability> => {
  const key = capabilityKey(feature, pythonPath, runtimeDir)
  const existing = cache.get(key)
  if (existing && existing.expiresAt > Date.now()) return existing.result
  const result: Promise<AnalysisRuntimeCapability> =
    feature === 'bpm-fix'
      ? resolveBpmFixRuntime({ cancelled: false }).then(
          () => ({ status: 'ready', error: '' }),
          () => ({ status: 'unusable', error: '' })
        )
      : runFeatureProbe(feature, pythonPath, runtimeDir, readinessFiles)
  cache.set(key, { expiresAt: Infinity, result })
  void result.then(
    ({ status }) => {
      const current = cache.get(key)
      if (!current || current.result !== result) return
      if (status === 'ready') {
        current.expiresAt =
          Date.now() +
          (usesCommonAnalysisRuntime(feature)
            ? ANALYSIS_RUNTIME_COMMON_PROBE_CACHE_TTL_MS
            : ANALYSIS_RUNTIME_FEATURE_PROBE_CACHE_TTL_MS)
        return
      }
      cache.delete(key)
    },
    () => {
      const current = cache.get(key)
      if (!current || current.result !== result) return
      cache.delete(key)
    }
  )
  return result
}

export const hasAnalysisRuntimeFeatureSupport = async (
  feature: AnalysisRuntimeFeature,
  pythonPath: string,
  runtimeDir: string
): Promise<boolean> =>
  (await probeAnalysisRuntimeFeature(feature, pythonPath, runtimeDir)).status === 'ready'
