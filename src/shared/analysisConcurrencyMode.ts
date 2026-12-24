export type AnalysisConcurrencyMode = 'smooth' | 'performance'

export const DEFAULT_ANALYSIS_CONCURRENCY_MODE: AnalysisConcurrencyMode = 'smooth'
export const SMOOTH_ANALYSIS_LIMIT = 2

export const normalizeAnalysisConcurrencyMode = (value: unknown): AnalysisConcurrencyMode =>
  value === 'performance' ? value : DEFAULT_ANALYSIS_CONCURRENCY_MODE
