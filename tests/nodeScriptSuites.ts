// These suites also run directly in packaging jobs with node --test.
export const nodeScriptSuites = [
  'scripts/audit-packaged-bundle.spec.mjs',
  'scripts/demucs-dev-runtime.spec.mjs',
  'scripts/demucs-model-ensure.spec.mjs',
  'scripts/macos-media-tools.spec.mjs',
  'scripts/merge-rekordbox-runtime-assets.spec.mjs',
  'scripts/prune-ffmpeg-dlls.spec.mjs',
  'scripts/publish-demucs-runtime-assets.spec.mjs',
  'scripts/verify-optional-component-packaging.spec.mjs'
]
