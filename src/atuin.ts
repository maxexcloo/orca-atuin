import type { Run } from './exec.ts'
import { CONTINUE_IN, type Message, type Mode, type Thread } from './protocol.ts'

const PAGE = 20
const MAX_TEXT = 8000

type RawSession = {
  atuin_id: string
  session_id: string
  harness: string
  host: string
  cwd?: string
  git_branch?: string
  model?: string
  started_at: string
  updated_at: string
  message_count: number
  title?: string
  preview?: string
  last_reply?: string
  parent_kind?: string
}
type RawMessage = {
  kind: string
  role?: string
  timestamp?: string
  content?: { type: string; text?: string; name?: string }[]
}

/** Text the harness added around what the person wrote. */
export function clean(text: string): string {
  return text
    .replace(/<(system-reminder|local-command-[a-z]+|command-[a-z]+)>[\s\S]*?(<\/\1>|$)/g, '')
    .replace(/<\/?pasted_content[^>]*>/g, '')
    .trim()
}

/** One line without Markdown marks. */
export function plain(text: string): string {
  return clean(text)
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|`+|^#+ |^> ?)/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function toThread(raw: RawSession): Thread {
  const title = raw.title || clean(raw.preview ?? '').split('\n')[0] || 'Untitled thread'
  return {
    id: raw.atuin_id,
    sessionId: raw.session_id,
    harness: raw.harness,
    hostId: raw.host,
    cwd: raw.cwd || null,
    branch: raw.git_branch || null,
    model: raw.model || null,
    createdAt: Date.parse(raw.started_at),
    updatedAt: Date.parse(raw.updated_at),
    messages: raw.message_count,
    title: title.slice(0, 160),
    preview: plain(raw.last_reply || raw.preview || '').slice(0, 200),
    subagent: raw.parent_kind === 'subagent'
  }
}

/** Atuin takes one argument per term; double quotes keep a phrase together. */
export function searchTerms(query: string): string[] {
  return [...query.matchAll(/"([^"]+)"|[^\s"]+/g)].map((match) => (match[1] ?? match[0]).trim()).filter(Boolean)
}

export function toMessages(ndjson: string): Message[] {
  const out: Message[] = []
  let index = 0
  for (const line of ndjson.split('\n')) {
    if (!line) continue
    const raw = JSON.parse(line) as RawMessage
    if (raw.kind !== 'message') continue
    if (raw.role !== 'user' && raw.role !== 'assistant') continue
    const blocks = raw.content ?? []
    const text = clean(blocks.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('\n\n'))
    const tools = blocks.filter((b) => b.type === 'tool_call').map((b) => b.name ?? 'tool')
    if (!text && !tools.length) continue
    const last = out.at(-1)
    // A run of tool calls with nothing said between them reads as one line.
    if (!text && last?.role === raw.role) {
      last.tools.push(...tools)
      continue
    }
    const shown = text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}\n\n… (shortened)` : text
    out.push({ index: index++, role: raw.role, at: Date.parse(raw.timestamp ?? ''), text: shown, tools })
  }
  return out
}

export function page(messages: Message[], end: number | null) {
  const stop = Math.max(0, Math.min(end ?? messages.length, messages.length))
  const start = Math.max(0, stop - PAGE)
  return { messages: messages.slice(start, stop), start, total: messages.length }
}

export function parseLastSync(status: string): number | null {
  const match = /^Last sync:\s*(\S+) (\d\d:\d\d:\d\d)(\.\d{1,3})?\d* ([+-]\d\d:\d\d)/m.exec(status)
  const at = match ? Date.parse(`${match[1]}T${match[2]}${match[3] ?? ''}${match[4]}`) : NaN
  return Number.isFinite(at) && at > 0 ? at : null
}

/** Every value is checked here because the command is typed into a shell, perhaps on another machine. */
export function resumeArgs(id: string, mode: Mode, harness: string, branch: string): string[] {
  if (!/^[0-9a-f]{32}$/.test(id)) throw new Error('That thread id is not valid.')
  if (branch && !/^(this|@?[0-9a-f-]{4,36})$/.test(branch)) {
    throw new Error('A branch is "this", @ and a host id, or the start of a message id.')
  }
  const args = ['threads', 'resume', id]
  if (mode === 'fork') args.push('--fork')
  if (mode === 'switch') args.push('--switch')
  if (mode === 'continue') {
    if (!(CONTINUE_IN as readonly string[]).includes(harness)) throw new Error('Choose an agent to continue in.')
    args.push('--in', harness)
  }
  if (branch) args.push('--branch', branch)
  return args
}

export function atuinClient(run: Run) {
  return {
    async list(): Promise<Thread[]> {
      const raw = JSON.parse(await run(['threads', 'list', '--style', 'json'])) as RawSession[]
      return raw.map(toThread)
    },
    async localHost(): Promise<string | null> {
      const raw = JSON.parse(await run(['threads', 'list', '--this-host', '--limit', '1', '--style', 'json'])) as RawSession[]
      return raw[0]?.host ?? null
    },
    async search(query: string, signal?: AbortSignal): Promise<Thread[]> {
      const terms = searchTerms(query)
      if (!terms.length) return []
      const out = await run(['threads', 'search', '--limit', '300', '--style', 'json', '--', ...terms], { signal })
      return (JSON.parse(out) as { session: RawSession }[]).map((hit) => toThread(hit.session))
    },
    async messages(id: string, signal?: AbortSignal): Promise<Message[]> {
      return toMessages(await run(['threads', 'show', '--style', 'ndjson', id], { signal, timeoutMs: 30_000 }))
    },
    async status(id: string): Promise<{ sync: string; capture: string }> {
      const raw = JSON.parse(await run(['threads', 'status', '--style', 'json', id]))
      return { sync: String(raw.sync ?? 'unknown'), capture: String(raw.capture ?? 'unknown') }
    },
    async lastSync(): Promise<number | null> {
      return parseLastSync(await run(['status']))
    },
    async sync(): Promise<void> {
      await run(['sync'], { timeoutMs: 110_000 })
    }
  }
}
