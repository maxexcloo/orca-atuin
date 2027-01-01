// Made-up panel data for tests, checks and screenshots.
import type { Overview, Page, SyncState, Thread } from './protocol.ts'

const at = Date.now()
const thread = (n: number, change: Partial<Thread>): Thread => ({
  id: String(n).repeat(32), sessionId: `s${n}`, harness: 'claude-code', hostId: 'mac', cwd: '/Users/me/app',
  branch: 'main', model: null, updatedAt: at - n * 3_600_000, messages: 40 * n, title: 'Fix the login redirect', subagent: false, ...change
})
export const threads = [
  thread(1, {}),
  thread(2, { harness: 'codex', hostId: 'box', cwd: '/srv/app', branch: 'cache-headers', title: 'Work out why cached pages go stale' }),
  thread(3, { hostId: 'box', cwd: '/srv/app', title: 'Plan the database upgrade' })
]
export const overview: Overview = {
  servers: [{ id: 'local', name: 'This computer', error: null }, { id: 'srv', name: 'Build server', error: null }],
  machines: [
    { id: 'mac', name: 'This computer', serverId: 'local', threads: 1 },
    { id: 'box', name: 'Build server', serverId: 'srv', threads: 2 }
  ],
  workspaces: [
    { id: 'a', serverId: 'local', executionHost: 'local', name: 'App', path: '/Users/me/app', project: 'app' },
    { id: 'b', serverId: 'srv', executionHost: 'local', name: 'App', path: '/srv/app', project: 'app' }
  ],
  focused: { serverId: 'local', workspaceId: 'a' }
}
export const transcript: Page = {
  messages: [
    { index: 0, role: 'user', at, text: 'Why does the login page redirect twice?', tools: [] },
    { index: 1, role: 'assistant', at, text: 'The **session cookie** is set after the first redirect.', tools: ['Read', 'Bash', 'Bash'] }
  ],
  start: 0, total: 2, sync: 'on', capture: 'on'
}
export const synced: SyncState = { running: false, lastSync: at - 120_000, error: null, live: true }
export const requests = {
  overview: () => overview,
  'threads.list': () => ({ threads, total: threads.length }),
  'thread.read': () => transcript,
  'thread.resume': () => ({ message: 'Opened in App on Build server.' }),
  'machine.assign': () => ({ ok: true as const }),
  'sync.status': () => synced,
  'sync.run': () => synced
}
