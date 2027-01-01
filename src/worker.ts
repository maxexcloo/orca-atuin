import { spawn, type ChildProcess } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { OrcaWorkerApi } from 'orca/worker'
import { atuinClient, page, resumeArgs, toThread } from './atuin.ts'
import { findAtuin, runner } from './exec.ts'
import { inFolders, matchMachines, orcaClient, projectName, scopeFolders } from './orca.ts'
import { CONTINUE_IN, HARNESSES, LOCAL, type Listing, type ListInput, type Overview, type Page, type ResumeInput, type SyncState, type Thread, type Workspace } from './protocol.ts'

const LIST_TTL = 60_000
const SERVERS_TTL = 60_000
const ASSIGNED = 'machines'
/** Orca's names for the agents whose Atuin names differ. */
const ORCA_AGENT: Record<string, string> = { 'claude-code': 'claude', vibe: 'mistral-vibe' }
const ORCA_RESUMES = new Set(['claude-code', 'codex', 'copilot', 'grok', 'hermes', 'kiro', 'opencode', 'pi', 'omp', 'antigravity'])

let stop: (() => void) | undefined

export default function activate(orca: OrcaWorkerApi): void {
  const setting = async (key: string) => orca.settings.get(key)
  const atuinPath = async () => findAtuin(String((await setting('atuinPath')) ?? '').trim())
  const atuin = atuinClient(runner(atuinPath))
  const cli = orcaClient(
    runner(() => {
      const path = process.env.ORCA_CLI_COMMAND
      if (!path) throw new Error('This Orca did not say where its command-line tool is (ORCA_CLI_COMMAND).')
      return path
    })
  )

  // Threads: read once, then kept current by `atuin threads tail`.
  let cache: { at: number; threads: Promise<Map<string, Thread>> } | null = null
  const threads = () => {
    if (!cache || Date.now() - cache.at > LIST_TTL) {
      const next = atuin.list().then((list) => new Map(list.map((thread) => [thread.id, thread])))
      const entry = { at: Date.now(), threads: next }
      cache = entry
      next.catch(() => cache === entry && (cache = null))
    }
    return cache.threads
  }

  // Servers and workspaces: a server that does not answer keeps the others usable.
  type Hosts = { servers: Overview['servers']; workspaces: Workspace[]; localHost: string | null }
  let hosts: { at: number; value: Promise<Hosts> } | null = null
  const loadHosts = async (): Promise<Hosts> => {
    const [servers, localHost] = await Promise.all([cli.servers(), atuin.localHost()])
    const lists = await Promise.all(
      servers.map((server) =>
        cli.workspaces(server.id).catch((error: Error) => {
          server.error = error.message
          return [] as Workspace[]
        })
      )
    )
    return { servers, workspaces: lists.flat(), localHost }
  }
  const getHosts = (refresh = false) => {
    if (refresh || !hosts || Date.now() - hosts.at > SERVERS_TTL) {
      const entry = { at: Date.now(), value: loadHosts() }
      hosts = entry
      entry.value.catch(() => hosts === entry && (hosts = null))
    }
    return hosts.value
  }

  const focusedWorkspace = async (workspaces: Workspace[]): Promise<Workspace | null> => {
    const context = await orca.host.call('workspace.readContext')
    return workspaces.find((workspace) => workspace.id === context?.workspaceId) ?? null
  }

  const overview = async (refresh: boolean): Promise<Overview> => {
    const [{ servers, workspaces, localHost }, all] = await Promise.all([getHosts(refresh), threads()])
    const assigned = ((await orca.storage.get(ASSIGNED)) ?? {}) as Record<string, string>
    const focused = await focusedWorkspace(workspaces)
    return {
      servers,
      workspaces,
      harnesses: HARNESSES.filter((name) => [...all.values()].some((thread) => thread.harness === name)),
      machines: matchMachines([...all.values()], servers, workspaces, localHost, assigned),
      focused: focused && { serverId: focused.serverId, workspaceId: focused.id }
    }
  }

  const list = async (input: ListInput, signal?: AbortSignal): Promise<Listing> => {
    const searched = input.query.trim() !== ''
    const [found, view] = await Promise.all([
      searched ? atuin.search(input.query, signal) : threads().then((map) => [...map.values()]),
      overview(false)
    ])
    const current = view.workspaces.find(
      (w) => w.id === view.focused?.workspaceId && w.serverId === view.focused.serverId
    )
    if (input.scope !== 'all' && !current) return { threads: [], counts: { all: 0, main: 0, subagents: 0 }, groups: [] }
    const folders = input.scope === 'all' ? null : scopeFolders(input.scope, current!, view.workspaces)
    const machines = new Map(view.machines.map((machine) => [machine.id, machine]))
    const serverOf = new Map(view.machines.map((machine) => [machine.id, machine.serverId]))
    const matched = found.filter(
      (thread) =>
        (!input.machine || thread.hostId === input.machine) &&
        (!input.harness || thread.harness === input.harness) &&
        (!folders || inFolders(thread, folders, serverOf))
    )
    const subagents = matched.filter((thread) => thread.subagent).length
    const kept = matched.filter((t) => input.kind === 'all' || t.subagent === (input.kind === 'subagents'))
    // Search results stay in Atuin's order of relevance.
    if (!searched) {
      const field = ({ updated: 'updatedAt', created: 'createdAt', messages: 'messages' } as const)[input.sort]
      kept.sort((a, b) => b[field] - a[field])
    }
    const groups = new Map<string, number>()
    const names = new Map<string, string>()
    const groupOf = (thread: Thread): string => {
      if (input.group === 'none') return ''
      const machine = machines.get(thread.hostId)
      if (input.group === 'machine') return machine?.name ?? 'New machine'
      const key = `${thread.hostId}\n${thread.cwd}`
      if (!names.has(key)) names.set(key, projectName(thread, machine?.serverId ?? null, view.workspaces))
      return names.get(key)!
    }
    const listed = kept.map((thread) => {
      const group = groupOf(thread)
      groups.set(group, (groups.get(group) ?? 0) + 1)
      return { ...thread, group }
    })
    return {
      threads: listed.slice(0, input.limit),
      counts: { all: matched.length, main: matched.length - subagents, subagents },
      groups: [...groups].map(([name, count]) => ({ name, count }))
    }
  }

  // Sync
  let state: SyncState = { running: false, lastSync: null, error: null, live: false }
  const publish = (change: Partial<SyncState>) => {
    state = { ...state, ...change }
    orca.panels.post('sync.changed', state)
    const text = state.running ? 'Syncing…' : state.error ? 'Atuin sync failed' : 'Atuin'
    const last = state.lastSync ? `Last synced ${new Date(state.lastSync).toLocaleString()}` : 'Not synced yet'
    void orca.host
      .call('statusBar.update', {
        id: 'sync',
        text,
        tone: state.error ? 'warning' : 'neutral',
        tooltip: (state.error ?? `${last}. Press to sync.`).slice(0, 256)
      })
      .catch((error: Error) => orca.log(`status bar: ${error.message}`))
  }
  let syncing: Promise<SyncState> | null = null
  const sync = () =>
    (syncing ??= (async () => {
      publish({ running: true, error: null })
      try {
        await atuin.sync()
        publish({ running: false, lastSync: await atuin.lastSync() })
        cache = null
        orca.panels.post('threads.changed', { at: Date.now() })
      } catch (error) {
        publish({ running: false, error: (error as Error).message })
      }
      return state
    })().finally(() => (syncing = null)))

  const resume = async (input: ResumeInput): Promise<string> => {
    const args = resumeArgs(input.id, input.mode, input.harness)
    const [thread, view] = await Promise.all([threads().then((map) => map.get(input.id)), overview(false)])
    if (!thread) throw new Error('Atuin no longer lists that thread. Refresh and try again.')
    const target = view.workspaces.find((w) => w.id === input.workspaceId && w.serverId === input.serverId)
    const server = view.servers.find((s) => s.id === input.serverId)
    if (!target || !server) throw new Error('That workspace is no longer available. Refresh and choose another.')
    const home = view.machines.find((machine) => machine.id === thread.hostId)?.serverId ?? null
    const here = target.serverId === LOCAL && target.executionHost === LOCAL

    // Orca resumes a local thread in its own folder itself, which also picks the right agent account.
    if (here && home === LOCAL && input.mode === 'resume' && target.path === thread.cwd && ORCA_RESUMES.has(thread.harness)) {
      const agent = ORCA_AGENT[thread.harness] ?? thread.harness
      const result = await orca.host.call('agent.resume', {
        workspaceId: target.id,
        agent: agent as 'claude',
        sessionId: thread.sessionId
      })
      await orca.host.call('terminal.focus', { terminalId: result.terminalId })
      return result.started ? `Resumed in ${target.name}.` : `Already open in ${target.name}.`
    }

    // Machines only share what was synced: push or pull here first, then pull on the other one.
    const away = !here
    if (away || home !== LOCAL) {
      const after = await sync()
      if (after.error) throw new Error(`Not resumed, because the sync failed: ${after.error}`)
    }
    const program = here ? quote(await atuinPath()) : 'atuin'
    const command = `${away ? 'atuin sync && ' : ''}${program} ${args.join(' ')}`
    const title = thread.title.replace(/[\u0000-\u001f]/g, ' ').slice(0, 60)
    if (target.serverId === LOCAL) {
      const { terminalId } = await orca.host.call('terminal.create', { workspaceId: target.id, title, command })
      await orca.host.call('terminal.focus', { terminalId })
      return `Opened in ${target.name}.`
    }
    const shown = await cli.openTerminal(target.serverId, target.id, title, command)
    return `Opened in ${target.name} on ${server.name}.${shown ? '' : ' Switch to that workspace to see it.'}`
  }

  orca.panels.handle('overview', ({ refresh }) => {
    if (refresh) cache = null
    return overview(refresh)
  })
  orca.panels.handle('threads.list', (input, { signal }) => list(input, signal))
  orca.panels.handle('thread.read', async ({ id, end }, { signal }): Promise<Page> => {
    const [messages, status] = await Promise.all([atuin.messages(id, signal), atuin.status(id)])
    return { ...page(messages, end), ...status }
  })
  orca.panels.handle('thread.resume', async (input) => ({ message: await resume(input) }))
  orca.panels.handle('agents.installed', async ({ serverId, workspaceId }) => {
    const installed = await cli.agents(serverId, workspaceId)
    return CONTINUE_IN.filter((name) => installed.includes(ORCA_AGENT[name] ?? name))
  })
  orca.panels.handle('machine.assign', async ({ machine, serverId }) => {
    const assigned = ((await orca.storage.get(ASSIGNED)) ?? {}) as Record<string, string>
    if (serverId) assigned[machine] = serverId
    else delete assigned[machine]
    await orca.storage.set(ASSIGNED, assigned)
    return { ok: true as const }
  })
  orca.panels.handle('sync.status', async () => {
    if (!state.running) state = { ...state, lastSync: await atuin.lastSync() }
    return state
  })
  orca.panels.handle('sync.run', sync)

  orca.commands.register('sync', async () => {
    const after = await sync()
    if (after.error) throw new Error(after.error)
    return 'Atuin threads synced.'
  })
  orca.commands.register('resume-latest', async () => {
    const { threads: found } = await list({
      query: '', scope: 'workspace', machine: '', harness: '', kind: 'main', sort: 'updated', group: 'none', limit: 1
    })
    const view = await overview(false)
    if (!found[0] || !view.focused) return 'Atuin has no threads for this workspace.'
    return resume({ id: found[0].id, ...view.focused, mode: 'resume', harness: '' })
  })

  // Live updates
  let tail: ChildProcess | undefined
  let stopped = false
  let retry: NodeJS.Timeout | undefined
  let notify: NodeJS.Timeout | undefined
  const changed = () => {
    notify ??= setTimeout(() => {
      notify = undefined
      orca.panels.post('threads.changed', { at: Date.now() })
    }, 5000)
  }
  const follow = async () => {
    const again = (reason: string) => {
      if (stopped || retry) return
      if (state.live) publish({ live: false })
      orca.log(`atuin threads tail stopped: ${reason}`)
      retry = setTimeout(() => {
        retry = undefined
        void follow()
      }, 30_000)
    }
    try {
      const file = await atuinPath()
      if (stopped) return
      const child = spawn(file, ['threads', 'tail', '--style', 'ndjson'], { stdio: ['ignore', 'pipe', 'ignore'] })
      tail = child
      child.on('spawn', () => publish({ live: true }))
      child.on('error', (error) => again(error.message))
      child.on('exit', (code) => again(`exit ${code}`))
      createInterface({ input: child.stdout }).on('line', (line) => {
        if (!line.slice(0, 200).includes('"kind":"session"')) return
        const thread = toThread(JSON.parse(line))
        // A failed read reports itself to whoever asked for the list.
        cache?.threads.then((map) => map.set(thread.id, thread), () => undefined)
        changed()
      })
    } catch (error) {
      again((error as Error).message)
    }
  }
  void follow()

  let timer: NodeJS.Timeout | undefined
  const schedule = async () => {
    clearInterval(timer)
    const minutes = Number((await setting('syncMinutes')) ?? 0)
    if (!stopped && minutes > 0) timer = setInterval(() => void sync(), minutes * 60_000)
  }
  void schedule()
  orca.settings.onDidChange(({ key }) => {
    if (key === 'syncMinutes') void schedule()
    if (key === 'atuinPath') {
      cache = hosts = null
      tail?.kill()
    }
  })

  stop = () => {
    stopped = true
    clearInterval(timer)
    clearTimeout(retry)
    clearTimeout(notify)
    tail?.kill()
  }
}

export function deactivate(): void {
  stop?.()
}

function quote(path: string): string {
  if (/^[\w./:\\-]+$/.test(path)) return path
  if (path.includes("'")) throw new Error(`The path to atuin has a quote in it: ${path}`)
  return process.platform === 'win32' ? `& '${path}'` : `'${path}'`
}
