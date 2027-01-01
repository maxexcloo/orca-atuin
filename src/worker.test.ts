import { afterEach, assert, mockHost, mountWorker, test, type TestWorker } from 'orca/testing'
import { fakePrograms, LOCAL_THREAD, REMOTE_THREAD } from './fixtures.ts'
import type { ResumeInput, Scope } from './protocol.ts'
import * as main from './worker.ts'

let worker: TestWorker | undefined
let programs: ReturnType<typeof fakePrograms> | undefined
afterEach(async () => {
  await worker?.deactivate()
  programs?.remove()
})

async function start(options?: Parameters<typeof fakePrograms>[0]) {
  programs = fakePrograms(options)
  process.env.ORCA_CLI_COMMAND = programs.orca
  const host = mockHost({
    settings: { atuinPath: programs.atuin },
    results: {
      'workspace.readContext': { workspaceId: 'r::/Users/me/app', branch: 'main', displayName: 'App', terminals: [] },
      'agent.resume': { terminalId: 't1', started: true },
      'terminal.create': { terminalId: 't2' },
      'terminal.focus': { focused: true },
      'statusBar.update': { ok: true }
    }
  })
  worker = await mountWorker(main, { host })
  return { worker, host, programs }
}
const list = (scope: Scope, query = '') => ({ query, scope, machine: '', harness: '', kind: 'all' as const, sort: 'updated' as const, group: 'project' as const, limit: 10 })
const resume = (change: Partial<ResumeInput>): ResumeInput => ({
  id: LOCAL_THREAD, serverId: 'local', workspaceId: 'r::/Users/me/app', mode: 'resume', harness: '', ...change
})

test('lists threads by workspace, project and search', async () => {
  const { worker } = await start()
  const ids = async (scope: Scope, query?: string) =>
    (await worker.request('threads.list', list(scope, query))).threads.map((t) => t.id)
  assert.deepEqual(await ids('workspace'), [LOCAL_THREAD])
  assert.deepEqual(await ids('project'), [REMOTE_THREAD, LOCAL_THREAD])
  assert.deepEqual(await ids('all', 'hello'), [LOCAL_THREAD])
  const listing = await worker.request('threads.list', list('project'))
  assert.deepEqual(listing.groups, [{ name: 'App', count: 2 }])
  assert.deepEqual(listing.counts, { all: 2, main: 2, subagents: 0 })
  const { machines } = await worker.request('overview', { refresh: false })
  assert.deepEqual(machines.map((m) => [m.id, m.serverId]), [['mac', 'local'], ['box', 'srv']])
  assert.deepEqual(worker.refusals, [])
})

test('Orca resumes a local thread itself', async () => {
  const { worker, host } = await start()
  await worker.request('thread.resume', resume({}))
  assert.deepEqual(host.callsOf('agent.resume')[0], {
    workspaceId: 'r::/Users/me/app', agent: 'claude', sessionId: 'session-1'
  })
  assert.equal(host.callsOf('terminal.create').length, 0)
  assert.deepEqual(worker.refusals, [])
})

test('forks locally through Atuin', async () => {
  const { worker, host, programs } = await start()
  await worker.request('thread.resume', resume({ mode: 'fork' }))
  const params = host.callsOf('terminal.create')[0] as { command: string }
  assert.equal(params.command, `${programs.atuin} threads resume ${LOCAL_THREAD} --fork`)
  assert.deepEqual(worker.refusals, [])
})

test('hands a thread to a paired server, syncing both sides', async () => {
  const { worker, programs } = await start()
  const { message } = await worker.request(
    'thread.resume', resume({ serverId: 'srv', workspaceId: 'r::/srv/app', mode: 'continue', harness: 'codex' })
  )
  assert.equal(message, 'Opened in App on Server.')
  const calls = programs.calls()
  const synced = calls.findIndex((c) => c[0] === 'atuin' && c[1] === 'sync')
  const made = calls.findIndex((c) => c[1] === 'terminal' && c[2] === 'create')
  assert.ok(synced >= 0 && synced < made)
  assert.equal(calls[made]![calls[made]!.indexOf('--command') + 1], `atuin sync && atuin threads resume ${LOCAL_THREAD} --in codex`)
  assert.equal(calls[made]![calls[made]!.indexOf('--environment') + 1], 'srv')
})

test('a failed sync stops a handover and is reported', async () => {
  const { worker, programs } = await start({ syncFails: true })
  await assert.rejects(worker.request('thread.resume', resume({ serverId: 'srv', workspaceId: 'r::/srv/app' })), /offline/)
  assert.ok(!programs.calls().some((c) => c[1] === 'terminal'))
  assert.match((await worker.request('sync.status')).error ?? '', /offline/)
})

test('an unreachable server leaves the rest working', async () => {
  const { worker } = await start({ serverDown: true })
  const { servers, workspaces } = await worker.request('overview', { refresh: false })
  assert.match(servers.find((s) => s.id === 'srv')?.error ?? '', /unreachable/)
  assert.deepEqual(workspaces.map((w) => w.serverId), ['local'])
  assert.equal((await worker.request('threads.list', list('all'))).threads.length, 2)
})

test('offers only the agents installed where the thread will open', async () => {
  const { worker, programs } = await start()
  assert.deepEqual(
    await worker.request('agents.installed', { serverId: 'srv', workspaceId: 'r::/srv/app' }), ['claude-code', 'vibe']
  )
  const call = programs.calls().find((c) => c[2] === 'installed')!
  assert.deepEqual(call.slice(3), ['--worktree', 'id:r::/srv/app', '--environment', 'srv', '--json'])
})
