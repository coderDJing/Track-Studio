import { spawn } from 'node:child_process'
import { access, stat } from 'node:fs/promises'
import { constants } from 'node:fs'
import { createInterface } from 'node:readline'
import { registerChildProcess } from './childProcessRegistry'
import type { SetAudioProblem } from '../../shared/setPreflight'

export async function checkSetAudio(
  executable: string,
  file: string,
  signal: AbortSignal
): Promise<SetAudioProblem | null> {
  signal.throwIfAborted()
  try {
    if (!(await stat(file)).isFile()) return { kind: 'unreadable' }
    await access(file, constants.R_OK)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    return { kind: code === 'ENOENT' || code === 'ENOTDIR' ? 'missing' : 'unreadable' }
  }
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    // Decode every frame. Sample the decoded timestamps once per second for the error location.
    const filter =
      "asetpts=PTS-STARTPTS,aselect='isnan(prev_selected_t)+gte(t-prev_selected_t,1)',ashowinfo"
    const child = spawn(
      executable,
      [
        '-nostdin',
        '-nostats',
        '-hide_banner',
        '-loglevel',
        'info',
        '-xerror',
        '-err_detect',
        'explode',
        '-protocol_whitelist',
        'file,pipe',
        '-i',
        file,
        '-map',
        '0:a:0',
        '-af',
        filter,
        '-abort_on',
        'empty_output',
        '-f',
        'null',
        '-'
      ],
      { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'], signal }
    )
    registerChildProcess(child, 'set-preflight')
    let seconds: number | undefined
    const lines = createInterface({ input: child.stderr })
    lines.on('line', (line) => {
      if (!line.includes('Parsed_ashowinfo')) return
      const time = line.match(/\bpts_time:([\d.e+-]+)/i)
      if (time && Number.isFinite(Number(time[1]))) seconds = Math.floor(Number(time[1]))
    })
    child.once('error', reject)
    child.once('close', (code, exitSignal) => {
      lines.close()
      if (signal.aborted || exitSignal) {
        reject(new Error('SET check interrupted'))
        return
      }
      resolve(code === 0 && seconds !== undefined ? null : { kind: 'decode', seconds })
    })
  })
}
