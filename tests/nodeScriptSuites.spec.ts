import { spawnSync } from 'node:child_process'
import { expect, it } from 'vitest'
import { nodeScriptSuites } from './nodeScriptSuites'

it.each(nodeScriptSuites)('runs %s with the Node test runner', (suite) => {
  const result = spawnSync(process.execPath, ['--test', suite], { encoding: 'utf8' })
  if (result.error) throw result.error
  expect(result.status, result.stdout + result.stderr).toBe(0)
})
