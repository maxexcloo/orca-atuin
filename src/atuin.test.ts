import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clean, page, parseLastSync, plain, resumeArgs, searchTerms, toMessages } from './atuin.ts'

const ID = '01a2ac4b14bb7180b81a65191f7340f7'

test('keeps quoted phrases together', () => {
  assert.deepEqual(searchTerms('fix "disk full" --now'), ['fix', 'disk full', '--now'])
  assert.deepEqual(searchTerms('  "" '), [])
})

test('builds resume commands', () => {
  assert.deepEqual(resumeArgs(ID, 'resume', '', ''), ['threads', 'resume', ID])
  assert.deepEqual(resumeArgs(ID, 'continue', 'codex', 'this'), ['threads', 'resume', ID, '--in', 'codex', '--branch', 'this'])
  assert.deepEqual(resumeArgs(ID, 'fork', 'codex', ''), ['threads', 'resume', ID, '--fork'])
})

test('refuses anything a shell could act on', () => {
  assert.throws(() => resumeArgs(`${ID}; rm x`, 'resume', '', ''))
  assert.throws(() => resumeArgs(ID, 'resume', '', '$(id)'))
  assert.throws(() => resumeArgs(ID, 'resume', '', 'this\nid'))
  assert.throws(() => resumeArgs(ID, 'continue', 'codex; id', ''))
  assert.throws(() => resumeArgs(ID, 'continue', 'amp', ''))
})

test('reads the last sync with its offset', () => {
  assert.equal(
    parseLastSync('[Local]\nLast sync: 2027-01-01 15:49:48.531583 +11:00\n'),
    Date.parse('2027-01-01T04:49:48.531Z')
  )
  assert.equal(parseLastSync('You are not logged in'), null)
})

test('drops harness text and folds runs of tool calls', () => {
  assert.equal(clean('<system-reminder>x</system-reminder>\nhello'), 'hello')
  const line = (role: string, content: unknown[]) =>
    JSON.stringify({ kind: 'message', role, timestamp: '2027-01-01T00:00:00Z', content })
  const call = (name: string) => ({ type: 'tool_call', name, input: {} })
  const messages = toMessages(
    [
      JSON.stringify({ kind: 'session' }),
      line('user', [{ type: 'text', text: 'hi' }]),
      line('assistant', [{ type: 'text', text: 'looking' }, call('Bash')]),
      line('tool', [{ type: 'tool_result', content: 'secret' }]),
      line('assistant', [call('Read')]),
      line('system', [{ type: 'text', text: 'no' }])
    ].join('\n')
  )
  assert.deepEqual(messages.map((m) => [m.index, m.role, m.text, m.tools]), [
    [0, 'user', 'hi', []],
    [1, 'assistant', 'looking', ['Bash', 'Read']]
  ])
})

test('pages from the end', () => {
  const messages = Array.from({ length: 45 }, (_, index) => ({ index, role: 'user' as const, at: 0, text: 'x', tools: [] }))
  assert.equal(page(messages, null).start, 25)
  assert.deepEqual([page(messages, 25).start, page(messages, 25).messages.length], [5, 20])
  assert.deepEqual([page(messages, 5).start, page(messages, 5).messages.length], [0, 5])
  assert.equal(page([], null).total, 0)
})

test('previews read as one plain line', () => {
  assert.equal(plain('**Done** — see [the PR](https://x.y/1)\n\n- `a_b` ok'), 'Done — see the PR - a_b ok')
})
