// Made-up threads for tests.
import type { Listed, Overview } from './protocol.ts'

const at = Date.now()
const thread = (n: number, change: Partial<Listed>): Listed => ({
  id: String(n).repeat(32), sessionId: `s${n}`, harness: 'claude-code', hostId: 'mac', cwd: '/Users/me/app',
  branch: 'main', model: null, createdAt: 0, updatedAt: at - n * 3_600_000, messages: 40 * n, title: 'Fix the login redirect', preview: 'The session cookie is set after the first redirect.', subagent: false, group: 'App', ...change
})
export const threads = [
  thread(1, {}),
  thread(2, { harness: 'codex', hostId: 'box', cwd: '/srv/app', branch: 'cache-headers', title: 'Work out why cached pages go stale', preview: 'The proxy ignores the new cache header.' }),
  thread(3, { hostId: 'box', cwd: '/srv/app', title: 'Plan the database upgrade', preview: 'Run it on a copy first, then switch over on Sunday.' })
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
  harnesses: ['claude-code', 'codex'],
  focused: { serverId: 'local', workspaceId: 'a' }
}
