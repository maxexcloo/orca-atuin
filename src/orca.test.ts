import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inFolders, inside, matchMachines, projectName, scopeFolders } from './orca.ts'
import type { Thread, Workspace } from './protocol.ts'

const thread = (hostId: string, cwd: string | null): Thread => ({
  id: 'a'.repeat(32), sessionId: 's', harness: 'codex', hostId, cwd, branch: null, model: null,
  createdAt: 0, updatedAt: 0, messages: 1, title: 't', preview: '', subagent: false
})
const workspace = (serverId: string, path: string, project: string | null = null): Workspace => ({
  id: `${serverId}::${path}`, serverId, executionHost: 'local', name: path, path, project
})
const servers = ['local', 'one', 'two'].map((id) => ({ id, name: id, error: null }))

test('a folder does not contain its longer-named sibling', () => {
  assert.equal(inside('/p/app-two', '/p/app'), false)
  assert.equal(inside('/p/app/src', '/p/app/'), true)
})

test('matches machines to servers by folder, and leaves a tie alone', () => {
  const threads = [thread('mac', '/Users/me/app'), thread('box', '/srv/app/x'), thread('tie', '/home/me/app')]
  const workspaces = [
    workspace('local', '/Users/me/app'), workspace('one', '/srv/app'),
    workspace('one', '/home/me/app'), workspace('two', '/home/me/app')
  ]
  const match = (assigned: Record<string, string>) =>
    Object.fromEntries(matchMachines(threads, servers, workspaces, 'mac', assigned).map((m) => [m.id, m.serverId]))
  assert.deepEqual(match({}), { mac: 'local', box: 'one', tie: null })
  assert.equal(match({ tie: 'two' }).tie, 'two')
})

test('a project covers its checkouts and removed worktrees on every server', () => {
  const focused = workspace('local', '/Users/me/app', 'github.com/me/app')
  const all = [
    focused, workspace('one', '/srv/app', 'github.com/me/app'), workspace('one', '/srv/other', 'github.com/me/other'),
    workspace('one', '/home/x/orca/workspaces/other/task', 'github.com/me/other')
  ]
  const folders = scopeFolders('project', focused, all)
  const serverOf = new Map([['mac', 'local'], ['box', 'one']])
  assert.equal(inFolders(thread('box', '/srv/app'), folders, serverOf), true)
  assert.equal(inFolders(thread('box', '/home/x/orca/workspaces/app/old-task'), folders, serverOf), true)
  assert.equal(inFolders(thread('box', '/srv/other'), folders, serverOf), false)
  assert.equal(inFolders(thread('mac', '/srv/app'), folders, serverOf), false)
  assert.equal(inFolders(thread('box', null), folders, serverOf), false)
  assert.deepEqual(scopeFolders('workspace', focused, all), [{ serverId: 'local', path: '/Users/me/app' }])
})

test('names a project by workspace, and by folder once the worktree is gone', () => {
  const all = [{ ...workspace('one', '/srv/app'), name: 'My App' }, { ...workspace('one', '/srv'), name: 'Everything' }]
  const name = (cwd: string | null) => projectName(thread('box', cwd), 'one', all)
  assert.equal(name('/srv/app/src'), 'My App')
  assert.equal(name('/home/x/orca/workspaces/app/old-task'), 'My App')
  assert.equal(name('/home/x/orca/workspaces/gone/task'), 'gone')
  assert.equal(name('/tmp/thing'), 'thing')
  assert.equal(name(null), 'No folder')
})
