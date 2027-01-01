// The panel <-> worker contract, declared once for both sides.
export const HARNESSES = [
  'claude-code', 'codex', 'copilot', 'grok', 'hermes', 'kiro',
  'opencode', 'pi', 'omp', 'amp', 'vibe', 'antigravity'
] as const
/** Atuin can capture Amp threads but cannot continue a thread in Amp. */
export const CONTINUE_IN = HARNESSES.filter((name) => name !== 'amp')

export const LOCAL = 'local'

export type Thread = {
  id: string
  sessionId: string
  harness: string
  hostId: string
  cwd: string | null
  branch: string | null
  model: string | null
  createdAt: number
  updatedAt: number
  messages: number
  title: string
  /** Start of the newest reply, or of the first prompt. */
  preview: string
  subagent: boolean
}
/** An Orca runtime: this computer (`local`) or a paired server. */
export type Server = { id: string; name: string; error: string | null }
export type Workspace = {
  id: string
  serverId: string
  /** Orca's execution host on that server: `local`, `ssh:…`. */
  executionHost: string
  name: string
  path: string
  /** Equal for checkouts of one repository on any server. */
  project: string | null
}
/** A machine Atuin captured threads on. */
export type Machine = { id: string; name: string; serverId: string | null; threads: number }
export type Overview = {
  servers: Server[]
  machines: Machine[]
  workspaces: Workspace[]
  /** Agents with at least one captured thread. */
  harnesses: string[]
  focused: { serverId: string; workspaceId: string } | null
}
export type Scope = 'workspace' | 'project' | 'all'
export type Kind = 'all' | 'main' | 'subagents'
export type Sort = 'updated' | 'created' | 'messages'
export type Grouping = 'project' | 'machine' | 'none'
export type ListInput = {
  query: string
  scope: Scope
  machine: string
  harness: string
  kind: Kind
  sort: Sort
  group: Grouping
  limit: number
}
export type Listed = Thread & { group: string }
export type Listing = {
  threads: Listed[]
  counts: Record<Kind, number>
  /** Every group with its full size, in the order its first thread sorts. */
  groups: { name: string; count: number }[]
}
export type Message = { index: number; role: 'user' | 'assistant'; at: number; text: string; tools: string[] }
export type Page = { messages: Message[]; start: number; total: number; sync: string; capture: string }
export type Mode = 'resume' | 'fork' | 'continue'
export type ResumeInput = {
  id: string
  serverId: string
  workspaceId: string
  mode: Mode
  harness: string
}
export type SyncState = { running: boolean; lastSync: number | null; error: string | null; live: boolean }

declare module 'orca' {
  interface PluginRequests {
    overview: { input: { refresh: boolean }; output: Overview }
    'threads.list': { input: ListInput; output: Listing }
    /** `end` is exclusive; null reads the newest page. */
    'thread.read': { input: { id: string; end: number | null }; output: Page }
    'thread.resume': { input: ResumeInput; output: { message: string } }
    /** Agents a thread can be handed to in that workspace. */
    'agents.installed': { input: { serverId: string; workspaceId: string }; output: string[] }
    'machine.assign': { input: { machine: string; serverId: string }; output: { ok: true } }
    'sync.status': { output: SyncState }
    'sync.run': { output: SyncState }
  }
  interface PluginPanelEvents {
    'threads.changed': { at: number }
    'sync.changed': SyncState
  }
}
