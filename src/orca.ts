import type { Run } from './exec.ts'
import { LOCAL, type Machine, type Scope, type Server, type Thread, type Workspace } from './protocol.ts'

type RawWorktree = { id: string; repoId?: string; path: string; displayName?: string; branch?: string; hostId?: string }
type RawRepo = { id: string; path: string; displayName?: string; gitRemoteIdentity?: { canonicalKey?: string } | null }

const trim = (path: string) => path.replace(/[\\/]+$/, '')
const base = (path: string) => trim(path).split(/[\\/]/).pop() ?? ''
const parent = (path: string) => trim(path).replace(/[\\/][^\\/]*$/, '')
export const inside = (path: string, dir: string) =>
  trim(path) === trim(dir) || path.startsWith(`${trim(dir)}/`) || path.startsWith(`${trim(dir)}\\`)

export function toWorkspaces(serverId: string, worktrees: RawWorktree[], repos: RawRepo[]): Workspace[] {
  const byId = new Map(repos.map((repo) => [repo.id, repo]))
  return worktrees.map((tree) => ({
    id: tree.id,
    serverId,
    executionHost: tree.hostId ?? LOCAL,
    name: tree.displayName || base(tree.path),
    path: tree.path,
    // A folder name alone does not prove two checkouts match, so only Git remotes count.
    project: byId.get(tree.repoId ?? '')?.gitRemoteIdentity?.canonicalKey ?? null
  }))
}

const selector = (workspaceId: string) => (workspaceId.startsWith('folder:') ? workspaceId : `id:${workspaceId}`)

export function orcaClient(run: Run) {
  const on = (serverId: string) => ['--environment', serverId, '--json']
  const call = async (args: string[], serverId: string, timeoutMs = 15_000) =>
    JSON.parse(await run([...args, ...on(serverId)], { timeoutMs })).result
  return {
    async servers(): Promise<Server[]> {
      const { environments } = JSON.parse(await run(['environment', 'list', '--json'])).result
      const paired = (environments as { id: string; name: string }[]).map(({ id, name }) => ({ id, name, error: null }))
      return [{ id: LOCAL, name: 'This computer', error: null }, ...paired]
    },
    async workspaces(serverId: string): Promise<Workspace[]> {
      const [trees, repos] = await Promise.all([
        call(['worktree', 'list', '--limit', '1000'], serverId),
        call(['repo', 'list'], serverId)
      ])
      return toWorkspaces(serverId, trees.worktrees, repos.repos)
    },
    /** Orca's ids of the agents that can start in a workspace, wherever that workspace runs them. */
    async agents(serverId: string, workspaceId: string): Promise<string[]> {
      const { agents } = await call(['agent', 'installed', '--worktree', selector(workspaceId)], serverId)
      return (agents as { id: string }[]).map(({ id }) => id)
    },
    /** Opens a terminal on a paired server, then asks Orca to show it. */
    async openTerminal(serverId: string, workspaceId: string, title: string, command: string): Promise<boolean> {
      const made = await call(
        ['terminal', 'create', '--worktree', selector(workspaceId), '--title', title, '--command', command],
        serverId,
        30_000
      )
      const shown = await call(['terminal', 'switch', '--terminal', made.terminal.handle], serverId).catch(() => null)
      return shown?.focus?.navigated === true
    }
  }
}

/**
 * Atuin names a machine only by id, so a paired server is recognised by its folders: the one
 * server whose workspaces hold most of the machine's threads. A tie is left for the person.
 */
export function matchMachines(
  threads: Thread[],
  servers: Server[],
  workspaces: Workspace[],
  localHost: string | null,
  assigned: Record<string, string>
): Machine[] {
  const byHost = Map.groupBy(threads, (thread) => thread.hostId)
  const machines = [...byHost].map(([id, own]): Machine => {
    let serverId = assigned[id] ?? null
    if (serverId === null && id === localHost) serverId = LOCAL
    if (serverId === null) {
      const scores = servers
        .filter((server) => server.id !== LOCAL)
        .map((server) => {
          const paths = workspaces.filter((w) => w.serverId === server.id && w.executionHost === LOCAL).map((w) => w.path)
          return { id: server.id, score: own.filter((t) => t.cwd && paths.some((path) => inside(t.cwd!, path))).length }
        })
        .filter(({ score }) => score > 0)
        .sort((a, b) => b.score - a.score)
      if (scores[0] && scores[0].score !== scores[1]?.score) serverId = scores[0].id
    }
    const server = servers.find((s) => s.id === serverId)
    return { id, name: server?.name ?? `Machine ${id.slice(-6)}`, serverId: server ? serverId : null, threads: own.length }
  })
  return machines.sort((a, b) => b.threads - a.threads)
}

/** Folders a scope covers on each server. */
export function scopeFolders(scope: Scope, focused: Workspace, workspaces: Workspace[]) {
  if (scope === 'workspace' || !focused.project) return [{ serverId: focused.serverId, path: focused.path }]
  const mine = workspaces.filter((w) => w.project === focused.project)
  const folders = mine.map((w) => ({ serverId: w.serverId, path: w.path }))
  // Orca keeps task worktrees in <root>/<project folder>/<task>; covering that folder also finds
  // threads whose worktree has since been removed.
  const names = new Set(mine.map((w) => base(w.path)))
  for (const w of workspaces) {
    const group = parent(w.path)
    if (!/[\\/]orca[\\/]workspaces[\\/][^\\/]+$/.test(group)) continue
    for (const name of names) folders.push({ serverId: w.serverId, path: `${parent(group)}/${name}` })
  }
  return folders
}

export function inFolders(
  thread: Thread,
  folders: { serverId: string; path: string }[],
  serverOf: Map<string, string | null>
): boolean {
  const server = serverOf.get(thread.hostId) ?? null
  return folders.some((f) => (server === null || server === f.serverId) && !!thread.cwd && inside(thread.cwd, f.path))
}

/** The project a thread belongs to, by its workspace, else by its folder. */
export function projectName(thread: Thread, serverId: string | null, workspaces: Workspace[]): string {
  if (!thread.cwd) return 'No folder'
  // Task worktrees outlive their workspace in Atuin, so read the project from Orca's layout.
  const task = /[\\/]orca[\\/]workspaces[\\/]([^\\/]+)/.exec(thread.cwd)
  const near = workspaces.filter((w) => serverId === null || w.serverId === serverId)
  const own = near.filter((w) => inside(thread.cwd!, w.path)).sort((a, b) => b.path.length - a.path.length)[0]
  const named = task ? workspaces.find((w) => base(w.path) === task[1]) : own
  return named?.name ?? task?.[1] ?? base(thread.cwd)
}
