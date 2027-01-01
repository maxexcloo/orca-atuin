// Stand-ins for the atuin and orca programs, used only by tests.
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const LOCAL_THREAD = '1'.repeat(32)
export const REMOTE_THREAD = '2'.repeat(32)

const session = (id: string, host: string, cwd: string, hour: number) => ({
  kind: 'session', atuin_id: id, session_id: `session-${id[0]}`, harness: 'claude-code', host, cwd,
  updated_at: `2026-12-01T0${hour}:00:00Z`, started_at: '2026-12-01T00:00:00Z', message_count: 3, title: `Thread ${id[0]}`
})
const sessions = [session(LOCAL_THREAD, 'mac', '/Users/me/app', 1), session(REMOTE_THREAD, 'box', '/srv/app', 2)]
const repo = (path: string) => ({ id: 'r', path, gitRemoteIdentity: { canonicalKey: 'github.com/me/app' } })
const tree = (path: string) => ({ id: `r::${path}`, repoId: 'r', path, displayName: 'App', hostId: 'local' })

export function fakePrograms(options: { syncFails?: boolean; serverDown?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'orca-atuin-test-'))
  const log = join(dir, 'log')
  const program = (name: string, body: string) => {
    const file = join(dir, name)
    writeFileSync(
      file,
      `#!${process.execPath}\nprocess.env.ELECTRON_RUN_AS_NODE = '1'
const a = process.argv.slice(2), out = (v) => console.log(typeof v === 'string' ? v : JSON.stringify(v))
require('node:fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify([${JSON.stringify(name)}, ...a]) + '\\n')
const sessions = ${JSON.stringify(sessions)}
${body}`
    )
    chmodSync(file, 0o755)
    return file
  }
  const atuin = program(
    'atuin',
    `const c = a.join(' ')
if (c.startsWith('threads list --this-host')) out([sessions[0]])
else if (c.startsWith('threads list')) out(sessions)
else if (c.startsWith('threads search')) out([{ session: sessions[0], score: 1 }])
else if (c.startsWith('threads status')) out({ capture: 'on', sync: 'on' })
else if (c.startsWith('threads show')) out({ kind: 'message', role: 'user', timestamp: '2026-12-01T00:00:00Z', content: [{ type: 'text', text: 'hello' }] })
else if (c.startsWith('threads tail')) setInterval(() => {}, 1000)
else if (c === 'status') out('Last sync: 2026-12-01 00:00:00.5 +00:00')
else if (c === 'sync') { if (${!!options.syncFails}) { console.error('offline'); process.exit(1) } }
else process.exit(2)`
  )
  const orca = program(
    'orca',
    `const c = a.slice(0, 2).join(' '), remote = a[a.indexOf('--environment') + 1] === 'srv', ok = (result) => out({ ok: true, result })
if (c === 'environment list') ok({ environments: [{ id: 'srv', name: 'Server' }] })
else if (remote && ${!!options.serverDown}) { out({ ok: false, error: { code: 'x', message: 'unreachable' } }); process.exit(1) }
else if (c === 'worktree list') ok({ worktrees: [remote ? ${JSON.stringify(tree('/srv/app'))} : ${JSON.stringify(tree('/Users/me/app'))}] })
else if (c === 'repo list') ok({ repos: [${JSON.stringify(repo('/x/app'))}] })
else if (c === 'agent installed') ok({ agents: [{ id: 'claude' }, { id: 'mistral-vibe' }, { id: 'gemini' }] })
else if (c === 'terminal create') ok({ terminal: { handle: 'term_1' } })
else if (c === 'terminal switch') ok({ focus: { navigated: true } })
else process.exit(2)`
  )
  return {
    atuin,
    orca,
    calls: (): string[][] =>
      existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [],
    remove: () => rmSync(dir, { recursive: true, force: true })
  }
}
