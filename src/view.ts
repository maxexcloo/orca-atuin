// What the panel works out without touching the page, so Node can test it.
import type { Grouping, Kind, Listed, Listing, Overview, Scope, Sort, Workspace } from './protocol.ts'

export type View = { scope: Scope; machine: string; harness: string; kind: Kind; sort: Sort; group: Grouping }
export const VIEW: View = { scope: 'project', machine: '', harness: '', kind: 'main', sort: 'updated', group: 'project' }

export const AGENT_NAMES: Record<string, string> = {
  'claude-code': 'Claude', codex: 'Codex', copilot: 'GitHub Copilot', grok: 'Grok', hermes: 'Hermes', kiro: 'Kiro',
  opencode: 'OpenCode', pi: 'Pi', omp: 'OMP', amp: 'Amp', vibe: 'Mistral Vibe', antigravity: 'Antigravity'
}

export function ago(at: number, now = Date.now()): string {
  const minutes = Math.floor((now - at) / 60_000)
  if (minutes < 1) return 'Just now'
  if (minutes < 60) return `${minutes}m ago`
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ago`
  const days = Math.floor(minutes / 1440)
  return days < 30 ? `${days}d ago` : days < 365 ? `${Math.floor(days / 30)}mo ago` : `${Math.floor(days / 365)}y ago`
}

/** Groups in the worker's order, leaving out those with no thread loaded yet. */
export function sections(listing: Listing): { name: string; count: number; threads: Listed[] }[] {
  const byGroup = new Map<string, Listed[]>()
  for (const thread of listing.threads) {
    const own = byGroup.get(thread.group)
    if (own) own.push(thread)
    else byGroup.set(thread.group, [thread])
  }
  return listing.groups.flatMap(({ name, count }) => {
    const threads = byGroup.get(name)
    return threads ? [{ name, count, threads }] : []
  })
}

/** Workspaces in the order someone would look: the likely ones, then each server's by name. */
export function targets(thread: Listed, overview: Overview): { heading: string; workspaces: Workspace[] }[] {
  const { servers, workspaces, focused } = overview
  const first = defaultTarget(thread, overview)
  const isFocused = (w: Workspace) => w.id === focused?.workspaceId && w.serverId === focused.serverId
  const project = workspaces.find((w) => keyOf(w) === first)?.project
  const likely = workspaces.filter((w) => keyOf(w) === first || isFocused(w) || (project && w.project === project))
  likely.sort((a, b) => Number(keyOf(b) === first) - Number(keyOf(a) === first))
  const rest = workspaces.filter((w) => !likely.includes(w)).sort((a, b) => a.name.localeCompare(b.name))
  return [
    { heading: 'Suggested', workspaces: likely },
    ...servers.map((s) => ({ heading: s.name, workspaces: rest.filter((w) => w.serverId === s.id) }))
  ].filter((group) => group.workspaces.length)
}

export const keyOf = (w: { serverId: string; id: string }) => JSON.stringify([w.serverId, w.id])

/** Where the thread ran if that folder is still a workspace, else the focused workspace. */
export function defaultTarget(thread: Listed, { machines, workspaces, focused }: Overview): string {
  const home = machines.find((m) => m.id === thread.hostId)?.serverId
  const own = workspaces
    .filter((w) => w.serverId === home && thread.cwd && (thread.cwd === w.path || thread.cwd.startsWith(`${w.path}/`)))
    .sort((a, b) => b.path.length - a.path.length)[0]
  if (own) return keyOf(own)
  return focused ? keyOf({ serverId: focused.serverId, id: focused.workspaceId }) : ''
}
