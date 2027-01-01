import {
  atom, Badge, Button, Callout, Collapsible, EmptyState, IconButton, Input, List, ListItem, Markdown,
  on, plugin, read, RelativeTime, Row, Select, Separator, set, Spinner, Stack, Switch, Text, update,
  type PanelContext
} from 'orca'
import {
  CONTINUE_IN, HARNESSES, type Machine, type Mode, type Overview, type Page, type Scope,
  type SyncState, type Thread, type Workspace
} from './protocol.ts'

const STEP = 40
/** Orca refuses a Select option whose value is empty. */
const NONE = 'none'
const picked = (value: string) => (value === NONE ? '' : value)
/** Updated this recently, the thread is probably still open somewhere. */
const RECENT = 2 * 60_000

const scope = atom<Scope>('scope', 'project', { persist: 'plugin' })
const harness = atom('harness', '', { persist: 'plugin' })
const machine = atom('machine', '', { persist: 'plugin' })
const subagents = atom('subagents', false, { persist: 'plugin' })
const query = atom('')
const limit = atom(STEP)

const view = atom<Overview | null>(null)
const found = atom<{ threads: Thread[]; total: number } | null>(null)
const sync = atom<SyncState | null>(null)
const failure = atom<string | null>(null)
const notice = atom<string | null>(null)

const open = atom<Thread | null>(null)
const transcript = atom<Page | null>(null)
const target = atom('')
const mode = atom<Mode>('resume')
const agent = atom('')
const branch = atom('')
const busy = atom(false)

const say = (error: unknown) => set(failure, (error as Error).message)
const key = (w: { serverId: string; id: string }) => JSON.stringify([w.serverId, w.id])

let latest = 0
async function load(): Promise<void> {
  const turn = ++latest
  try {
    const answer = await plugin.request('threads.list', {
      query: read(query), scope: read(scope), machine: read(machine),
      harness: read(harness), subagents: read(subagents), limit: read(limit)
    }, { timeoutMs: 60_000 })
    // A slower, older answer must not replace a newer one.
    if (turn !== latest) return
    set(found, answer)
    set(failure, null)
  } catch (error) {
    if (turn === latest) say(error)
  }
}
async function refresh(force: boolean): Promise<void> {
  try {
    set(view, await plugin.request('overview', { refresh: force }, { timeoutMs: 60_000 }))
  } catch (error) {
    return say(error)
  }
  await load()
}
function filter(change: () => void): void {
  change()
  set(limit, STEP)
  void load()
}

export function setup(ctx: PanelContext): void {
  let workspace: string | undefined
  ctx.subscriptions.push(
    plugin.on('threads.changed', () => void (read(ctx.visible) && !read(open) && load())),
    plugin.on('sync.changed', (state) => set(sync, state)),
    on('workspace.changed', ({ context }) => {
      // Also fires for terminals opening and closing, which change nothing here.
      const id = context?.workspaceId ?? ''
      if (workspace !== undefined && workspace !== id) void refresh(false)
      workspace = id
    })
  )
  void refresh(false)
  plugin.request('sync.status').then((state) => set(sync, state), say)
}

/** Where the thread ran if that folder is still a workspace, else the focused workspace. */
function defaultTarget(thread: Thread, { machines, workspaces, focused }: Overview): string {
  const home = machines.find((m) => m.id === thread.hostId)?.serverId
  const own = workspaces
    .filter((w) => w.serverId === home && thread.cwd && (thread.cwd === w.path || thread.cwd.startsWith(`${w.path}/`)))
    .sort((a, b) => b.path.length - a.path.length)[0]
  if (own) return key(own)
  return focused ? key({ serverId: focused.serverId, id: focused.workspaceId }) : ''
}

async function readPage(id: string, end: number | null): Promise<void> {
  set(transcript, null)
  try {
    const answer = await plugin.request('thread.read', { id, end }, { timeoutMs: 60_000 })
    if (read(open)?.id === id) set(transcript, answer)
  } catch (error) {
    say(error)
  }
}
function show(thread: Thread): void {
  const overview = read(view)
  set(open, thread)
  set(target, overview ? defaultTarget(thread, overview) : '')
  set(mode, 'resume')
  set(agent, '')
  set(branch, '')
  set(notice, null)
  set(failure, null)
  void readPage(thread.id, null)
}
function back(): void {
  set(open, null)
  set(transcript, null)
  set(notice, null)
  set(failure, null)
  void load()
}
async function resume(thread: Thread): Promise<void> {
  const [serverId, workspaceId] = JSON.parse(read(target)) as [string, string]
  set(busy, true)
  set(notice, null)
  set(failure, null)
  try {
    const answer = await plugin.request('thread.resume', {
      id: thread.id, serverId, workspaceId, mode: read(mode), harness: read(agent), branch: read(branch).trim()
    }, { timeoutMs: 120_000 })
    set(notice, answer.message)
  } catch (error) {
    say(error)
  } finally {
    set(busy, false)
  }
}
async function assign(id: string, serverId: string): Promise<void> {
  try {
    await plugin.request('machine.assign', { machine: id, serverId })
    await refresh(false)
  } catch (error) {
    say(error)
  }
}

function Messages() {
  const error = read(failure)
  const note = read(notice)
  return (
    <Stack gap="sm">
      {error && <Callout tone="danger" title="Something went wrong">{error}</Callout>}
      {note && <Callout tone="success">{note}</Callout>}
    </Stack>
  )
}

function SyncRow() {
  const state = read(sync)
  return (
    <Row justify="between">
      <Text muted size="xs">
        {state?.running ? 'Syncing…' : state?.lastSync ? <>Synced <RelativeTime at={state.lastSync} /></> : 'Not synced yet'}
        {state && !state.live ? ' · live updates paused' : ''}
      </Text>
      <Row gap="xs">
        <IconButton icon="download" label="Sync now" size="xs" variant="ghost" disabled={state?.running ?? true}
          onPress={() => plugin.request('sync.run', undefined, { timeoutMs: 120_000 }).then((next) => set(sync, next), say)} />
        <IconButton icon="refresh" label="Refresh" size="xs" variant="ghost" onPress={() => refresh(true)} />
      </Row>
    </Row>
  )
}

function Machines({ overview }: { overview: Overview }) {
  const unknown = overview.machines.filter((m) => !m.serverId).length
  return (
    <Collapsible title="Machines" description={unknown ? `${unknown} not matched to an Orca server` : undefined}>
      <Stack gap="sm">
        <Text muted size="xs">Threads open on the Orca server you match each machine to.</Text>
        {overview.machines.map((m) => (
          <Select key={m.id} label={`Machine ${m.id.slice(-6)} · ${m.threads} threads`} value={m.serverId ?? NONE}
            options={[{ value: NONE, label: 'Automatic' }, ...overview.servers.map((s) => ({ value: s.id, label: s.name }))]}
            onChange={(value) => assign(m.id, picked(value))} />
        ))}
      </Stack>
    </Collapsible>
  )
}

const folder = (path: string | null) => path?.split(/[\\/]/).filter(Boolean).pop() ?? 'no folder'

function ThreadList({ overview }: { overview: Overview }) {
  const result = read(found)
  const names = new Map(overview.machines.map((m: Machine) => [m.id, m.name]))
  const everything = read(scope) === 'all'
  return (
    <Stack gap="sm">
      <Input label="Search threads" labelHidden type="search" placeholder="Search transcripts, then press Enter"
        defaultValue={read(query)}
        onChange={(value) => value === '' && read(query) !== '' && filter(() => set(query, ''))}
        onSubmit={(value) => filter(() => set(query, value))} />
      <Select label="Show" labelHidden value={read(scope)}
        options={[
          { value: 'workspace', label: 'This workspace' },
          { value: 'project', label: 'This project, on every server' },
          { value: 'all', label: 'All threads' }
        ]}
        onChange={(value) => filter(() => set(scope, value as Scope))} />
      <Collapsible title="Filters">
        <Stack gap="sm">
          <Select label="Machine" value={read(machine) || NONE}
            options={[{ value: NONE, label: 'Any machine' }, ...overview.machines.map((m) => ({ value: m.id, label: m.name }))]}
            onChange={(value) => filter(() => set(machine, picked(value)))} />
          <Select label="Agent" value={read(harness) || NONE}
            options={[{ value: NONE, label: 'Any agent' }, ...HARNESSES.map((name) => ({ value: name, label: name }))]}
            onChange={(value) => filter(() => set(harness, picked(value)))} />
          <Switch label="Include subagents" checked={read(subagents)}
            onChange={(value) => filter(() => set(subagents, value))} />
        </Stack>
      </Collapsible>
      {overview.servers.filter((s) => s.error).map((s) => (
        <Callout key={s.id} tone="warning" title={`${s.name} did not answer`}>{s.error}</Callout>
      ))}
      {!result && !read(failure) && <Spinner label="Loading threads" />}
      {result && !result.threads.length && (
        <EmptyState icon="layers" title="No threads found"
          description={!everything && !overview.focused ? 'No workspace is focused. Choose All threads.' : 'Try a wider view or fewer filters.'} />
      )}
      {result && result.threads.length > 0 && (
        <List label="Threads">
          {result.threads.map((thread) => (
            <ListItem key={thread.id} title={thread.title} onPress={() => show(thread)}
              description={`${folder(thread.cwd)}${thread.branch ? ` · ${thread.branch}` : ''}`}>
              <Row gap="xs" wrap>
                <Badge>{thread.harness}</Badge>
                <Badge tone="accent">{names.get(thread.hostId) ?? 'New machine'}</Badge>
                {thread.subagent && <Badge>subagent</Badge>}
                <Text muted size="xs"><RelativeTime at={thread.updatedAt} format="short" /> · {thread.messages}</Text>
              </Row>
            </ListItem>
          ))}
        </List>
      )}
      {result && result.total > result.threads.length && (
        <Button variant="ghost" onPress={() => { update(limit, (n) => n + STEP); return load() }}>
          Show more ({result.total - result.threads.length} left)
        </Button>
      )}
      <Separator />
      <Machines overview={overview} />
    </Stack>
  )
}

const ACTIONS: Record<Mode, string> = {
  resume: 'Resume', fork: 'Fork', continue: 'Continue in another agent', switch: 'Switch branch'
}

function Resume({ thread, overview }: { thread: Thread; overview: Overview }) {
  const servers = new Map(overview.servers.map((s) => [s.id, s.name]))
  const choice = overview.workspaces.find((w: Workspace) => key(w) === read(target))
  const home = overview.machines.find((m) => m.id === thread.hostId)
  const moving = choice && choice.serverId !== home?.serverId
  const doing = read(mode)
  const ready = choice && !read(busy) && (doing !== 'continue' || read(agent) !== '')
  return (
    <Stack gap="sm">
      <Select label="Open in" value={choice ? read(target) : ''} placeholder="Choose a workspace"
        options={overview.workspaces.slice(0, 500).map((w) => ({
          value: key(w), label: `${w.name} · ${w.executionHost === 'local' ? servers.get(w.serverId) : w.executionHost}`
        }))}
        onChange={(value) => set(target, value)} />
      <Select label="Action" value={doing}
        options={Object.entries(ACTIONS).map(([value, label]) => ({ value, label }))}
        onChange={(value) => set(mode, value as Mode)} />
      {doing === 'continue' && (
        <Select label="Agent" value={read(agent)} placeholder="Choose an agent"
          options={CONTINUE_IN.filter((name) => name !== thread.harness).map((name) => ({ value: name, label: name }))}
          onChange={(value) => set(agent, value)} />
      )}
      <Collapsible title="Branch" description="For a thread continued separately on several machines">
        <Input label="Branch" labelHidden placeholder="this, @host id or message id" value={read(branch)}
          onChange={(value) => set(branch, value)} />
      </Collapsible>
      {moving && doing === 'resume' && (
        <Callout tone="neutral">Threads sync first. Carrying on in both places splits the thread into branches.</Callout>
      )}
      {Date.now() - thread.updatedAt < RECENT && doing === 'resume' && (
        <Callout tone="warning">This thread was active moments ago and may still be open. Fork it to be safe.</Callout>
      )}
      <Button icon="play" disabled={!ready} onPress={() => resume(thread)}>
        {read(busy) ? 'Opening…' : ACTIONS[doing]}
      </Button>
    </Stack>
  )
}

function Detail({ thread, overview }: { thread: Thread; overview: Overview }) {
  const text = read(transcript)
  const from = overview.machines.find((m) => m.id === thread.hostId)?.name ?? 'New machine'
  const end = text ? text.start + text.messages.length : 0
  return (
    <Stack gap="md">
      <Button variant="ghost" size="sm" icon="collapse" onPress={back}>All threads</Button>
      <Stack gap="xs">
        <Text weight="semibold">{thread.title}</Text>
        <Text muted size="xs">{thread.harness} · {from} · <RelativeTime at={thread.updatedAt} /></Text>
        <Text muted size="xs">{thread.cwd ?? 'No folder recorded'}</Text>
        {text && text.sync !== 'on' && <Text tone="warning" size="xs">This thread does not sync to your other machines.</Text>}
      </Stack>
      <Messages />
      <Resume thread={thread} overview={overview} />
      <Separator />
      {!text && !read(failure) && <Spinner label="Loading transcript" />}
      {text && (
        <Row justify="between">
          <Button size="xs" variant="ghost" disabled={text.start === 0} onPress={() => readPage(thread.id, text.start)}>Earlier</Button>
          <Text muted size="xs">{text.total ? `${text.start + 1}–${end} of ${text.total}` : 'Nothing to read'}</Text>
          <Button size="xs" variant="ghost" disabled={end >= text.total}
            onPress={() => readPage(thread.id, Math.min(end + 20, text.total))}>Later</Button>
        </Row>
      )}
      {text?.messages.map((message) => (
        <Stack key={String(message.index)} gap="xs">
          <Text size="xs" weight="semibold" tone={message.role === 'user' ? 'accent' : 'neutral'}>
            {message.role === 'user' ? 'You' : 'Agent'}
          </Text>
          {message.text && <Markdown content={message.text} />}
          {message.tools.length > 0 && (
            <Text muted size="xs">
              {message.tools.length} tool {message.tools.length === 1 ? 'call' : 'calls'}: {[...new Set(message.tools)].slice(0, 6).join(', ')}
            </Text>
          )}
        </Stack>
      ))}
    </Stack>
  )
}

export default function Panel() {
  const overview = read(view)
  const thread = read(open)
  if (overview && thread) return <Detail thread={thread} overview={overview} />
  return (
    <Stack gap="sm">
      <SyncRow />
      <Messages />
      {overview ? <ThreadList overview={overview} /> : !read(failure) && <Spinner label="Loading threads and servers" />}
    </Stack>
  )
}
