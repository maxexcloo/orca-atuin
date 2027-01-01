import { execFile } from 'node:child_process'
import { access, constants } from 'node:fs/promises'
import { delimiter, isAbsolute, join } from 'node:path'

export type RunOptions = { timeoutMs?: number; signal?: AbortSignal }
/** Runs a program without a shell and resolves with its stdout. */
export type Run = (args: string[], options?: RunOptions) => Promise<string>

export function runner(program: () => string | Promise<string>): Run {
  return async (args, { timeoutMs = 20_000, signal } = {}) => {
    const file = await program()
    return new Promise((resolve, reject) => {
      execFile(
        file,
        args,
        { timeout: timeoutMs, signal, maxBuffer: 512 * 1024 * 1024, encoding: 'utf8' },
        (error, stdout, stderr) => {
          if (!error) return resolve(stdout)
          // `orca --json` reports failures on stdout.
          const detail = orcaError(stdout) ?? stderr.trim().split('\n')[0]
          const reason = error.killed ? `timed out after ${Math.round(timeoutMs / 1000)}s` : detail || error.message
          reject(new Error(`${file.split(/[\\/]/).pop()} ${args[0]}: ${reason}`))
        }
      )
    })
  }
}

function orcaError(stdout: string): string | null {
  try {
    return JSON.parse(stdout).error?.message ?? null
  } catch {
    return null
  }
}

async function runnable(path: string): Promise<boolean> {
  return access(path, constants.X_OK).then(() => true, () => false)
}

/** An explicit path must work; only an empty setting searches. */
export async function findAtuin(setting: string): Promise<string> {
  if (setting) {
    if (isAbsolute(setting) && (await runnable(setting))) return setting
    throw new Error(`Atuin Path in this plugin's settings is not a runnable file: ${setting}`)
  }
  const names = process.platform === 'win32' ? ['atuin.exe'] : ['atuin']
  for (const dir of (process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
    for (const name of names) if (await runnable(join(dir, name))) return join(dir, name)
  }
  const shell = process.env.SHELL
  if (shell && process.platform !== 'win32') {
    const found = await runner(() => shell)(['-lc', 'command -v atuin'], { timeoutMs: 5000 }).catch(() => '')
    const path = found.trim().split('\n').pop() ?? ''
    if (isAbsolute(path) && (await runnable(path))) return path
  }
  throw new Error("Atuin was not found. Set Atuin Path in this plugin's settings.")
}
