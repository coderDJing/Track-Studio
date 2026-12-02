import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const exec = promisify(execFile)
export async function assertSeratoClosed() {
  let running = false
  if (process.platform === 'darwin') {
    try {
      await exec('pgrep', ['-ix', 'Serato DJ( Lite| Pro)?'])
      running = true
    } catch (error) {
      if (!(error && typeof error === 'object' && 'code' in error && error.code === 1)) throw error
    }
  } else if (process.platform === 'win32') {
    const { stdout } = await exec('tasklist', ['/fo', 'csv', '/nh'])
    running = /^"Serato DJ(?: Lite| Pro)?\.exe"/im.test(stdout)
  }
  if (running) throw new Error('请先退出 Serato DJ，再修改桌面曲库。')
}
