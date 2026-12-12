import { execFileSync } from 'node:child_process'
import { mkdirSync, copyFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const cwd = fileURLToPath(new URL('../rust_package/vst-host/', import.meta.url))
const options = { cwd, stdio: 'inherit', windowsHide: true }
const name = 'frkb-vst-host' + (process.platform === 'win32' ? '.exe' : '')
const dir = path.join(cwd, 'target', 'bundle')
const output = path.join(dir, name)
mkdirSync(dir, { recursive: true })
for (const license of ['vst3-host.LICENSE', 'vst3.LICENSE', 'winit.LICENSE']) {
  copyFileSync(path.join(cwd, license), path.join(dir, license))
}
function build(target) {
  const args = ['build', '--locked', '--release', '--target-dir', 'target']
  if (target) args.push('--target', target)
  execFileSync('cargo', args, options)
  return path.join(cwd, 'target', target ?? '', 'release', name)
}
if (process.platform === 'darwin' && process.argv.includes('--package')) {
  const inputs = ['aarch64-apple-darwin', 'x86_64-apple-darwin'].map(build)
  execFileSync('lipo', ['-create', ...inputs, '-output', output], options)
} else {
  copyFileSync(build(), output)
}
