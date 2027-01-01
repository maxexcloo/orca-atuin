import assert from 'node:assert/strict'
import { test } from 'node:test'
import { overview, threads } from './samples.ts'
import { ago, defaultTarget, sections, targets } from './view.ts'

test('opens a thread where it ran, else in the focused workspace', () => {
  assert.equal(defaultTarget(threads[1]!, overview), '["srv","b"]')
  assert.equal(defaultTarget({ ...threads[1]!, cwd: '/srv/app-two' }, overview), '["local","a"]')
  assert.equal(defaultTarget({ ...threads[1]!, cwd: null }, { ...overview, focused: null }), '')
})

test('keeps full group sizes and skips groups not loaded', () => {
  const groups = [{ name: 'App', count: 9 }, { name: 'Later', count: 2 }]
  const made = sections({ threads, groups, counts: { all: 11, main: 11, subagents: 0 } })
  assert.deepEqual(made.map((s) => [s.name, s.count, s.threads.length]), [['App', 9, threads.length]])
})

test('times read as Orca shows them', () => {
  const now = Date.parse('2027-01-01T00:00:00Z')
  const read = (minutes: number) => ago(now - minutes * 60_000, now)
  assert.deepEqual([0, 5, 119, 1440, 43200, 525600].map(read), ['Just now', '5m ago', '1h ago', '1d ago', '1mo ago', '1y ago'])
})

test('suggests where the thread ran first, then its project', () => {
  const other = { ...overview.workspaces[0]!, id: 'c', name: 'Zed', project: null }
  const groups = targets(threads[1]!, { ...overview, workspaces: [...overview.workspaces, other] })
  assert.deepEqual(groups.map((g) => [g.heading, g.workspaces.map((w) => w.id)]), [['Suggested', ['b', 'a']], ['This computer', ['c']]])
})
