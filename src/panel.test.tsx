import { afterEach, assert, mockHost, mount, test, type TestPanel } from 'orca/testing'
import * as module from './panel.tsx'
import type { ResumeInput } from './protocol.ts'
import { requests } from './samples.ts'

let panel: TestPanel | undefined
afterEach(() => panel?.unmount())

test('opens a remote thread on its own server and resumes it there', async () => {
  const sent: ResumeInput[] = []
  panel = await mount(module, {
    host: mockHost({
      requests: { ...requests, 'thread.resume': (input: ResumeInput) => (sent.push(input), { message: 'Opened.' }) }
    })
  })
  await panel.press({ role: 'button', text: /cached pages/ })
  assert.ok(panel.find({ text: /session cookie/ }) ?? panel.find({ type: 'Markdown' }))
  await panel.press({ role: 'button', text: 'Resume' })
  assert.deepEqual(sent, [
    { id: '2'.repeat(32), serverId: 'srv', workspaceId: 'b', mode: 'resume', harness: '', branch: '' }
  ])
  assert.ok(panel.find({ text: 'Opened.' }))
  assert.deepEqual(panel.errors, [])
  assert.deepEqual(panel.warnings, [])
  assert.deepEqual(panel.refusals, [])
})

test('continuing needs an agent', async () => {
  const sent: ResumeInput[] = []
  panel = await mount(module, {
    host: mockHost({
      requests: { ...requests, 'thread.resume': (input: ResumeInput) => (sent.push(input), { message: 'Opened.' }) }
    })
  })
  await panel.press({ role: 'button', text: /login redirect/ })
  await panel.select({ label: 'Action' }, 'continue')
  await panel.select({ label: 'Agent' }, 'codex')
  await panel.press({ role: 'button', text: 'Continue in another agent' })
  assert.equal(sent[0]?.harness, 'codex')
  assert.deepEqual(panel.errors, [])
})
