import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import { parseDiffFilesRawZ, syncGitIndexEolStat } from './sync-git-index-eol-stat.mjs'

const scriptPath = fileURLToPath(new URL('./sync-git-index-eol-stat.mjs', import.meta.url))

const runGit = (cwd, args, env = process.env) =>
  execFileSync('git', args, {
    cwd,
    env,
    encoding: 'utf8'
  })

const createTempGitRepo = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'frkb-eol-stat-sync-'))
  runGit(dir, ['init'])
  runGit(dir, ['config', 'user.name', 'Test User'])
  runGit(dir, ['config', 'user.email', 'test@example.com'])
  runGit(dir, ['config', 'core.autocrlf', 'false'])
  runGit(dir, ['config', 'core.eol', 'lf'])
  fs.writeFileSync(path.join(dir, '.gitattributes'), '* text=auto eol=lf\n')
  runGit(dir, ['add', '.gitattributes'])
  runGit(dir, ['commit', '-m', 'chore: init'])
  return dir
}

describe('sync-git-index-eol-stat', () => {
  it('parseDiffFilesRawZ 仅保留模式未变的普通文件 M 记录', () => {
    const raw = [
      ':100644 100644 e7f78cc21171e98b6fd25e342384dd011514e354 0000000000000000000000000000000000000000 M\0src/a.scss\0',
      ':100644 100755 e7f78cc21171e98b6fd25e342384dd011514e354 0000000000000000000000000000000000000000 M\0src/mode.sh\0',
      ':100644 000000 e7f78cc21171e98b6fd25e342384dd011514e354 0000000000000000000000000000000000000000 D\0src/deleted.ts\0',
      ':000000 100644 0000000000000000000000000000000000000000 0000000000000000000000000000000000000000 A\0src/intent.ts\0',
      ':160000 160000 e7f78cc21171e98b6fd25e342384dd011514e354 0000000000000000000000000000000000000000 M\0vendor/sub\0',
      ':100755 100755 b744e4c016a150cd2a56cc8f948e6cbdd489547a 0000000000000000000000000000000000000000 M\0scripts/中文 文件.sh\0'
    ].join('')

    expect(parseDiffFilesRawZ(raw)).toEqual([
      {
        mode: '100644',
        oid: 'e7f78cc21171e98b6fd25e342384dd011514e354',
        path: 'src/a.scss'
      },
      {
        mode: '100755',
        oid: 'b744e4c016a150cd2a56cc8f948e6cbdd489547a',
        path: 'scripts/中文 文件.sh'
      }
    ])
  })

  it('仅刷新 CRLF 转 LF 造成的假脏缓存，且不影响真实未暂存与部分暂存改动', () => {
    const dir = createTempGitRepo()
    try {
      const staleFile = 'stale.ts'
      const unicodeFile = '中文 路径.scss'
      const unstagedFile = 'unstaged.ts'
      const partialFile = 'partial.ts'

      fs.writeFileSync(path.join(dir, staleFile), 'const a = 1\nconst b = 2\n')
      fs.writeFileSync(path.join(dir, unicodeFile), '.a {\n  color: red;\n}\n')
      fs.writeFileSync(path.join(dir, unstagedFile), 'const x = 1\n')
      fs.writeFileSync(path.join(dir, partialFile), 'const p = 1\n')
      runGit(dir, ['add', '.'])
      runGit(dir, ['commit', '-m', 'feat: seed files'])

      // 模拟 CRLF 暂存后被 Prettier 原地改写为 LF（无内容 diff）
      fs.writeFileSync(path.join(dir, staleFile), 'const a = 1\r\nconst b = 3\r\n')
      fs.writeFileSync(path.join(dir, unicodeFile), '.a {\r\n  color: blue;\r\n}\r\n')
      runGit(dir, ['add', staleFile, unicodeFile])
      fs.writeFileSync(path.join(dir, staleFile), 'const a = 1\nconst b = 3\n')
      fs.writeFileSync(path.join(dir, unicodeFile), '.a {\n  color: blue;\n}\n')

      // 真实未暂存修改
      fs.writeFileSync(path.join(dir, unstagedFile), 'const x = 2\n')

      // 部分暂存修改（工作区还有额外未暂存行）
      fs.writeFileSync(path.join(dir, partialFile), 'const p = 2\n')
      runGit(dir, ['add', partialFile])
      fs.writeFileSync(path.join(dir, partialFile), 'const p = 2\nconst q = 3\n')

      const beforeStatus = runGit(dir, ['-c', 'core.quotepath=false', 'status', '--porcelain'])
      expect(beforeStatus).toContain(`MM ${staleFile}`)
      expect(beforeStatus).toContain(`MM "${unicodeFile}"`)

      const result = syncGitIndexEolStat({ cwd: dir })
      expect(result.refreshedFiles.sort()).toEqual([staleFile, unicodeFile].sort())

      const afterStatus = runGit(dir, ['-c', 'core.quotepath=false', 'status', '--porcelain'])
      expect(afterStatus).toContain(`M  ${staleFile}`)
      expect(afterStatus).toContain(`M  "${unicodeFile}"`)
      expect(afterStatus).not.toContain(`MM ${staleFile}`)
      expect(afterStatus).not.toContain(`MM "${unicodeFile}"`)
      expect(afterStatus).toContain(` M ${unstagedFile}`)
      expect(afterStatus).toContain(`MM ${partialFile}`)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('在 pre-commit 钩子中兼容 git add+commit、带路径 commit 与 commit -a 三种提交方式', () => {
    const dir = createTempGitRepo()
    try {
      const targetFiles = ['case1.ts', 'case2.ts', 'case3.ts']
      for (const file of targetFiles) {
        fs.writeFileSync(path.join(dir, file), 'export const v = 0\n')
      }
      runGit(dir, ['add', '.'])
      runGit(dir, ['commit', '-m', 'feat: seed commit modes'])

      // 模拟 pre-commit：先将磁盘上的 CRLF 改写为 LF（类似 lint-staged/Prettier 但不触发 git add），再执行同步脚本
      const nodeBin = process.execPath.replace(/\\/g, '/')
      const normalizedScript = scriptPath.replace(/\\/g, '/')
      const hookContent = [
        '#!/bin/sh',
        `"${nodeBin}" -e "const fs=require('node:fs'); for (const f of ['case1.ts','case2.ts','case3.ts']) { const buf=fs.readFileSync(f,'utf8'); if (buf.includes('\\r\\n')) fs.writeFileSync(f, buf.replace(/\\r\\n/g, '\\n')); }" || exit 1`,
        `"${nodeBin}" "${normalizedScript}" || exit 1`,
        ''
      ].join('\n')
      fs.writeFileSync(path.join(dir, '.git', 'hooks', 'pre-commit'), hookContent, { mode: 0o755 })

      // 1. 常规 git add + git commit
      fs.writeFileSync(path.join(dir, 'case1.ts'), 'export const v = 1\r\n')
      runGit(dir, ['add', 'case1.ts'])
      runGit(dir, ['commit', '-m', 'test: normal commit'])
      expect(runGit(dir, ['status', '--porcelain']).trim()).toBe('')
      expect(fs.readFileSync(path.join(dir, 'case1.ts'), 'utf8')).toBe('export const v = 1\n')

      // 2. 带路径 git commit <file>（会生成 next-index-*.lock 与 index.lock）
      fs.writeFileSync(path.join(dir, 'case2.ts'), 'export const v = 2\r\n')
      runGit(dir, ['commit', '-m', 'test: pathspec commit', 'case2.ts'])
      expect(runGit(dir, ['status', '--porcelain']).trim()).toBe('')
      expect(fs.readFileSync(path.join(dir, 'case2.ts'), 'utf8')).toBe('export const v = 2\n')

      // 3. git commit -a（使用 index.lock）
      fs.writeFileSync(path.join(dir, 'case3.ts'), 'export const v = 3\r\n')
      runGit(dir, ['commit', '-a', '-m', 'test: commit -a'])
      expect(runGit(dir, ['status', '--porcelain']).trim()).toBe('')
      expect(fs.readFileSync(path.join(dir, 'case3.ts'), 'utf8')).toBe('export const v = 3\n')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
