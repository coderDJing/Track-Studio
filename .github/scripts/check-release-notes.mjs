import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const stagedFile = (file) =>
  execFileSync('git', ['show', ':' + file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

export function checkReleaseNotes(version, read = (file) => readFileSync(file, 'utf8')) {
  if (/^\d+\.\d+\.\d+-rc\.\d+$/.test(version)) return
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('无效的发布版本号')
  const file = `.github/release-notes/${version}.md`
  let notes
  try {
    notes = read(file)
      .replace(/<!--[\s\S]*?-->/g, '')
      .trim()
  } catch {
    throw new Error(`正式版缺少 ${file}，请先撰写中英文更新说明并将文件加入提交。`)
  }
  if (/full\s+changelog/i.test(notes)) {
    throw new Error(`${file} 含有 Full Changelog，请用面向用户的更新说明替代。`)
  }
  const title = `# Track Studio ${version}`
  const lines = notes.split(/\r?\n/).map((line) => line.trim())
  const zh = lines.indexOf(`${title} 中文更新说明`)
  const body = (section) => section.filter((line) => !/^(#|>|https?:\/\/)/.test(line)).join(' ')
  if (
    lines[0] !== title ||
    zh < 1 ||
    !/[a-z]+\s+[a-z]+/i.test(body(lines.slice(1, zh))) ||
    !/\p{Script=Han}/u.test(body(lines.slice(zh + 1)))
  ) {
    throw new Error(`${file} 需要对应版本的英文和中文标题及正文，请参照 2.0.2.md。`)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const target = process.argv[2]
    if (target === '--staged') {
      // 未暂存的说明不会进入标签，必须检查索引里的文件。
      checkReleaseNotes(JSON.parse(stagedFile('package.json')).version, stagedFile)
    } else {
      checkReleaseNotes(target)
    }
  } catch (error) {
    process.stderr.write(error.message + '\n')
    process.exitCode = 1
  }
}
