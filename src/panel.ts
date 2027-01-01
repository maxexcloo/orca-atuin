import { AGENT_GLYPHS, AGENT_IMAGES } from './agent-icons.ts'
import {
  LOCAL, type Grouping, type Kind, type Listed, type Listing, type Mode, type Overview, type Page, type ResumeInput, type Scope, type Sort, type SyncState, type Workspace
} from './protocol.ts'
import { ago, AGENT_NAMES, defaultTarget, keyOf, sections, targets, VIEW, type View } from './view.ts'

const STEP = 100
/** Updated this recently, the thread is probably still open somewhere. */
const RECENT = 2 * 60_000

// DOM helpers. Thread text only ever becomes text nodes.
type Child = Node | string | null | false | undefined
type Props = Record<string, unknown>
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: (Child | Child[])[]) {
  const node = document.createElement(tag)
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue
    if (typeof value === 'function') node.addEventListener(name, value as EventListener)
    else node.setAttribute(name, value === true ? '' : String(value))
  }
  node.append(...children.flat().filter((child): child is Node | string => !!child))
  return node
}
function svg(box: string, size: number, paths: Props[], attributes: Props = {}) {
  const make = (tag: string, props: Props) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag)
    for (const [name, value] of Object.entries(props)) node.setAttribute(name, String(value))
    return node
  }
  const root = make('svg', { viewBox: box, width: size, height: size, 'aria-hidden': true, ...attributes })
  root.append(...paths.map((path) => make('path', path)))
  return root
}
const ICONS = {
  branch: 'M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM15 6a9 9 0 0 0-9 9',
  check: 'M20 6 9 17l-5-5',
  copy: 'M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2ZM4 16a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2',
  down: 'm6 9 6 6 6-6',
  filter: 'M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4',
  message: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  play: 'm6 3 14 9-14 9Z',
  refresh: 'M3 12a9 9 0 0 1 15-6.7L21 8M21 3v5h-5M21 12a9 9 0 0 1-15 6.7L3 16M8 16H3v5',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16ZM21 21l-4.3-4.3',
  server: 'M4 2h16a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2ZM4 14h16a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2ZM6 6h.01M6 18h.01',
  turtle: 'M12 10l2 4v3a1 1 0 0 0 1 1h2a1 1 0 0 0 1-1v-3a8 8 0 1 0-16 0v3a1 1 0 0 0 1 1h2a1 1 0 0 0 1-1v-3l2-4zM4.82 7.9L8 10M15.18 7.9L12 10M16.93 10H20a2 2 0 0 1 0 4H2',
  warning: 'm12 3 10 18H2ZM12 9v5M12 17.5h.01',
  x: 'M18 6 6 18M6 6l12 12'
}
const icon = (name: keyof typeof ICONS, size = 12, className = '') =>
  svg('0 0 24 24', size, [{ d: ICONS[name] }], {
    fill: 'none', stroke: 'currentColor', 'stroke-width': name === 'more' ? 3 : 2,
    'stroke-linecap': 'round', 'stroke-linejoin': 'round', class: className
  })
function agentIcon(harness: string) {
  const glyph = AGENT_GLYPHS[harness]
  if (glyph) return svg(glyph.box, 14, glyph.paths, { fill: glyph.color ?? 'currentColor' })
  const image = AGENT_IMAGES[harness]
  if (image) return h('img', { class: 'agent', src: `../assets/agents/${image}.png`, width: 14, height: 14, alt: '' })
  return h('span', { class: 'agent letters' }, harness.slice(0, 2))
}

// State
let view: View = VIEW
let query = ''
let limit = STEP
let overview: Overview | null = null
let listing: Listing | null = null
let sync: SyncState | null = null
let failure: string | null = null
let loading = false
let statusOpen = false
let expanded: string | null = null
const closed = new Set<string>()

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
const machineName = (id: string) => overview?.machines.find((m) => m.id === id)?.name ?? 'New machine'

/** Only threads from elsewhere say where; most are from this computer. */
const away = (thread: Listed) =>
  view.group !== 'machine' && !view.machine && overview?.machines.find((m) => m.id === thread.hostId)?.serverId !== LOCAL

let turn = 0
async function load(refresh?: 'focus' | 'all'): Promise<void> {
  const mine = ++turn
  loading = true
  drawHeader()
  try {
    if (refresh || !overview) {
      const next = await orca.plugin.request('overview', { refresh: refresh === 'all' }, { timeoutMs: 60_000 })
      if (mine !== turn) return
      overview = next
    }
    const next = await orca.plugin.request('threads.list', { ...view, query, limit }, { timeoutMs: 60_000 })
    if (mine !== turn) return
    listing = next
    failure = null
  } catch (error) {
    if (mine !== turn) return
    failure = message(error)
  }
  loading = false
  draw()
}
function change(next: Partial<View>): void {
  view = { ...view, ...next }
  limit = STEP
  void orca.storage.set('view', view)
  draw()
  void load()
}

// Menus
type Item = { label: string; run: () => void; on?: boolean; count?: number; icon?: Element } | { heading: string } | 'line'
let menu: HTMLElement | null = null
function closeMenu(focus = false): void {
  if (!menu) return
  const opener = document.querySelector<HTMLElement>('[aria-expanded="true"][aria-haspopup]')
  opener?.setAttribute('aria-expanded', 'false')
  if (focus) opener?.focus()
  menu.remove()
  menu = null
}
function openMenu(anchor: HTMLElement, items: Item[]): void {
  const again = anchor.getAttribute('aria-expanded') === 'true'
  closeMenu()
  if (again) return
  const radio = items.some((item) => typeof item === 'object' && 'on' in item)
  menu = h('div', { class: 'menu', role: 'menu' },
    items.map((item) => {
      if (item === 'line') return h('hr')
      if ('heading' in item) return h('div', { class: 'label' }, item.heading)
      return h('button', {
        role: item.on === undefined ? 'menuitem' : 'menuitemradio', 'aria-checked': item.on === undefined ? null : String(item.on),
        click: () => { closeMenu(true); item.run() }
      },
      radio && h('span', { class: 'tick' }, item.on ? icon('check', 14) : null),
      item.icon, h('span', { class: 'cut' }, item.label),
      item.count !== undefined && h('span', { class: 'num' }, String(item.count)))
    }))
  anchor.setAttribute('aria-expanded', 'true')
  document.body.append(menu)
  const from = anchor.getBoundingClientRect()
  const size = menu.getBoundingClientRect()
  const below = from.bottom + 4
  menu.style.left = `${Math.max(8, Math.min(from.left, innerWidth - size.width - 8))}px`
  menu.style.top = `${below + size.height > innerHeight - 8 ? Math.max(8, from.top - size.height - 4) : below}px`
  ;(menu.querySelector<HTMLElement>('[aria-checked="true"]') ?? menu.querySelector('button'))?.focus()
}
addEventListener('pointerdown', (event) => {
  const at = event.target as Element
  if (menu && !menu.contains(at) && !at.closest('[aria-haspopup]')) closeMenu()
})
addEventListener('keydown', (event) => {
  if (!menu) return
  if (event.key === 'Escape') return closeMenu(true)
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  event.preventDefault()
  const all = Array.from(menu.querySelectorAll('button'))
  const at = all.indexOf(document.activeElement as HTMLButtonElement)
  all[(at + (event.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus()
})
const opens = (items: () => Item[]) => ({
  'aria-haspopup': 'menu', 'aria-expanded': 'false',
  click: (event: Event) => { event.stopPropagation(); openMenu(event.currentTarget as HTMLElement, items()) }
})
function picker(value: string, items: () => Item[], name: string) {
  return h('button', { class: 'ghost', 'aria-label': `${name}: ${value}`, ...opens(items) }, h('span', { class: 'cut' }, value), icon('down'))
}

// Layout: the search box is made once, so drawing never takes its focus.
const title = h('div', { class: 'title' })
const scopes = h('div', { class: 'scope', role: 'radiogroup', 'aria-label': 'Threads to show' })
const clear = h('button', { class: 'ghost icon', 'aria-label': 'Clear search', hidden: true, click: () => search('') }, icon('x'))
const box = h('input', {
  placeholder: 'Search threads', 'aria-label': 'Search threads', spellcheck: 'false',
  input: () => search(box.value, 300),
  keydown: (event: KeyboardEvent) => { if (event.key === 'Escape') search('') }
})
const status = h('div', { class: 'status' })
const alerts = h('div')
const bar = h('div', { class: 'bar' })
const list = h('main')
const footer = h('footer', { hidden: true })
let typing: ReturnType<typeof setTimeout> | undefined
function search(text: string, wait = 0): void {
  if (box.value !== text) box.value = text
  clear.hidden = !text
  clearTimeout(typing)
  typing = setTimeout(() => {
    if (query === text.trim()) return
    query = text.trim()
    limit = STEP
    void load()
  }, wait)
}

function drawHeader(): void {
  const machines = overview?.machines ?? []
  const filtered = view.harness !== '' || view.group !== VIEW.group
  title.replaceChildren(
    h('h1', { class: 'cut' }, 'Atuin Threads'),
    h('button', {
      class: 'ghost', title: 'Machine', ...opens(() => [
        { label: 'All Machines', on: !view.machine, run: () => change({ machine: '' }) },
        ...machines.map((m) => ({ label: m.name, count: m.threads, on: view.machine === m.id, run: () => change({ machine: m.id }) }))
      ])
    }, icon('server'), h('span', { class: 'cut' }, view.machine ? machineName(view.machine) : 'All Machines')),
    h('button', {
      class: 'ghost icon', title: filtered ? 'View Options (changed)' : 'View Options', 'aria-label': 'View Options', ...opens(() => [
        { heading: 'Group By' },
        ...([['project', 'Project'], ['machine', 'Machine'], ['none', 'None']] as [Grouping, string][]).map(([group, label]) => (
          { label, on: view.group === group, run: () => change({ group }) })),
        'line', { heading: 'Agent' },
        { label: 'All Agents', on: !view.harness, run: () => change({ harness: '' }) },
        ...(overview?.harnesses ?? []).map((name) => ({
          label: AGENT_NAMES[name] ?? name, icon: agentIcon(name), on: view.harness === name, run: () => change({ harness: name })
        }))
      ])
    }, icon('filter', 12)),
    h('button', { class: 'ghost icon', title: 'Refresh Threads', 'aria-label': 'Refresh Threads', click: () => load('all') },
      icon('refresh', 12, loading ? 'spin' : ''))
  )
  scopes.replaceChildren(...([['workspace', 'Workspace'], ['project', 'Project'], ['all', 'All']] as [Scope, string][]).map(([scope, label]) =>
    h('button', { role: 'radio', 'aria-checked': String(view.scope === scope), click: () => change({ scope }) }, label)))
}

function drawStatus(): void {
  const down = overview?.servers.filter((server) => server.error) ?? []
  const bad = sync?.error || down.length
  const text = sync?.running ? 'Syncing threads' : sync?.error ? 'Sync failed' : down.length ? `${down.map((s) => s.name).join(', ')} did not answer`
    : !sync ? 'Checking sync' : sync.lastSync ? 'Threads synced' : 'Not synced yet'
  status.replaceChildren(
    h('button', { class: 'strip', 'aria-expanded': String(statusOpen), click: () => { statusOpen = !statusOpen; drawStatus() } },
      icon(sync?.running || !sync ? 'refresh' : bad ? 'warning' : 'check', 12, sync?.running ? 'spin' : ''),
      h('span', { class: 'cut' }, text),
      h('span', { class: 'end' }, sync?.lastSync ? ago(sync.lastSync) : ''),
      icon('down', 12, statusOpen ? 'turn' : ''))
  )
  if (!statusOpen) return
  status.append(h('div', { class: 'open' },
    sync?.error && h('div', { class: 'note bad' }, sync.error),
    down.map((server) => h('div', { class: 'note bad' }, `${server.name}: ${server.error}`)),
    sync && !sync.live && h('div', { class: 'note' }, 'Live updates are paused. Atuin will be tried again shortly.'),
    h('button', { class: 'button', disabled: sync?.running, click: () => void orca.plugin.request('sync.run', undefined, { timeoutMs: 120_000 }).then(setSync, fail) },
      icon('refresh'), 'Sync Now'),
    overview && h('div', { class: 'label' }, 'Machines'),
    (overview?.machines ?? []).map((m) => h('div', { class: 'pair' },
      h('span', { class: 'cut' }, m.serverId ? m.name : `Machine ${m.id.slice(-6)}`, ' ', h('span', { class: 'num' }, String(m.threads))),
      picker(overview?.servers.find((s) => s.id === m.serverId)?.name ?? 'Not matched', () => [
        { heading: 'Orca server' },
        { label: 'Match Automatically', run: () => assign(m.id, '') },
        ...overview!.servers.map((s) => ({ label: s.name, run: () => assign(m.id, s.id) }))
      ], 'Orca server')))
  ))
}
const setSync = (next: SyncState) => { sync = next; drawStatus() }
const fail = (error: unknown) => { failure = message(error); draw() }
const assign = (machine: string, serverId: string) =>
  void orca.plugin.request('machine.assign', { machine, serverId }).then(() => load('focus'), fail)

const KINDS: Record<Kind, string> = { all: 'All threads', main: 'Main threads', subagents: 'Sub-agents' }
const SORTS: Record<Sort, string> = { updated: 'Last updated', created: 'Created', messages: 'Most messages' }

function drawList(): void {
  const counts = listing?.counts
  const shown = counts?.[view.kind] ?? 0
  bar.replaceChildren(
    h('button', { class: 'ghost', ...opens(() => (Object.keys(KINDS) as Kind[]).map((kind) => (
      { label: KINDS[kind], count: counts?.[kind], on: view.kind === kind, run: () => change({ kind }) }))) },
    h('span', { class: 'cut' }, KINDS[view.kind]),
    counts && h('span', { class: 'num' }, shown === counts.all ? String(shown) : `${shown}/${counts.all}`), icon('down')),
    query
      ? h('span', { class: 'muted', style: 'padding-right: 6px' }, 'Best match')
      : h('button', { class: 'ghost muted', ...opens(() => (Object.keys(SORTS) as Sort[]).map((sort) => (
        { label: SORTS[sort], on: view.sort === sort, run: () => change({ sort }) }))) }, h('span', { class: 'cut' }, SORTS[view.sort]), icon('down'))
  )
  alerts.replaceChildren(...(failure ? [h('div', { class: 'note bad', style: 'margin: 8px', role: 'alert' }, failure)] : []))

  const wanted: { key: string; sign: string; make: () => HTMLElement }[] = []
  if (!listing) {
    if (!failure) wanted.push({ key: 'wait', sign: '', make: () => h('div', { class: 'empty' }, icon('refresh', 20, 'spin'), 'Loading threads') })
  } else if (!listing.threads.length) {
    const focus = view.scope !== 'all' && !overview?.focused
    wanted.push({
      key: 'none', sign: String(focus), make: () => h('div', { class: 'empty' }, icon('turtle', 28),
        h('strong', {}, query ? 'No matching threads' : 'No threads'),
        focus ? 'No workspace is focused. Choose All to see every thread.' : 'Try a wider view or other options.')
    })
  } else {
    for (const { name, count, threads } of sections(listing)) {
      const shut = closed.has(name)
      if (view.group !== 'none') {
        wanted.push({
          key: `group ${name}`, sign: `${count} ${shut}`, make: () => h('button', {
            class: `group${shut ? ' closed' : ''}`, 'aria-expanded': String(!shut),
            click: () => { shut ? closed.delete(name) : closed.add(name); drawList() }
          }, icon('down'), h('span', { class: 'cut' }, name), h('span', { class: 'num' }, String(count)))
        })
      }
      if (shut && view.group !== 'none') continue
      for (const thread of threads) {
        const open = expanded === thread.id
        // An open card keeps its node, so a live update never disturbs what is being read or typed.
        const sign = open ? 'open' : JSON.stringify([thread, ago(thread.updatedAt), machineName(thread.hostId)])
        wanted.push({ key: thread.id, sign, make: () => card(thread, open) })
      }
    }
  }
  reconcile(wanted)
  const left = shown - (listing?.threads.length ?? 0)
  footer.hidden = !listing || left <= 0
  footer.replaceChildren(h('button', { class: 'ghost', disabled: loading, click: () => { limit += STEP; void load() } }, 'Show more threads'))
}
const nodes = new Map<string, { sign: string; node: HTMLElement }>()
function reconcile(wanted: { key: string; sign: string; make: () => HTMLElement }[]): void {
  const keys = new Set(wanted.map((item) => item.key))
  for (const [key, { node }] of nodes) if (!keys.has(key)) { node.remove(); nodes.delete(key) }
  let next = list.firstElementChild
  for (const { key, sign, make } of wanted) {
    const old = nodes.get(key)
    let node = old?.node
    if (!old || old.sign !== sign) {
      const made = make()
      if (node) {
        if (next === node) next = made
        node.replaceWith(made)
      }
      node = made
      nodes.set(key, { sign, node })
    }
    if (next === node) next = node!.nextElementSibling
    else list.insertBefore(node!, next)
  }
}

function card(thread: Listed, open: boolean): HTMLElement {
  const toggle = () => { expanded = open ? null : thread.id; drawList() }
  const local = { thread, target: overview ? defaultTarget(thread, overview) : '' }
  return h('article', { class: `card${open ? ' open' : ''}`, click: toggle },
    h('div', { class: 'top' },
      h('h2', { class: open ? '' : 'cut' }, thread.title),
      h('span', { class: 'num', title: new Date(thread.updatedAt).toLocaleString() }, ago(thread.updatedAt)),
      h('button', {
        class: 'ghost icon', title: 'Thread Actions', 'aria-label': `Actions for ${thread.title}`, ...opens(() => [
          { label: 'Resume', icon: icon('play', 14), run: () => quick(local, 'resume') },
          { label: 'Fork', icon: icon('branch', 14), run: () => quick(local, 'fork') },
          'line',
          { label: 'Copy Resume Command', icon: icon('copy', 14), run: () => copy(`atuin threads resume ${thread.id}`) }
        ])
      }, icon('more', 14))),
    !open && h('div', { class: 'preview muted cut' }, thread.preview || 'No conversation preview available'),
    h('div', { class: 'meta' },
      h('span', { title: AGENT_NAMES[thread.harness] ?? thread.harness, style: 'display: inline-flex' }, agentIcon(thread.harness)),
      open && thread.model && h('span', { class: 'cut' }, thread.model),
      h('span', { class: 'count' }, icon('message'), String(thread.messages)),
      thread.subagent && h('span', {}, 'Sub-agent'),
      away(thread) && h('span', { class: 'host' }, icon('server'), h('span', { class: 'cut' }, machineName(thread.hostId)))),
    open && detail(local)
  )
}
function copy(text: string): void {
  // Frames may be refused the async clipboard; the selection route works from a click.
  const field = h('textarea', { style: 'position: fixed; opacity: 0' })
  field.value = text
  document.body.append(field)
  field.select()
  const copied = document.execCommand('copy')
  field.remove()
  if (!copied) fail(new Error('Orca did not allow copying.'))
}

type Local = { thread: Listed; target: string }
async function send({ thread, target }: Local, mode: Mode, harness = ''): Promise<string> {
  const choice = overview?.workspaces.find((w) => keyOf(w) === target)
  if (!choice) throw new Error('Choose a workspace to open it in.')
  const input: ResumeInput = { id: thread.id, serverId: choice.serverId, workspaceId: choice.id, mode, harness }
  return (await orca.plugin.request('thread.resume', input, { timeoutMs: 120_000 })).message
}
/** From a card's menu; anything that needs a choice opens the details instead. */
function quick(local: Local, mode: Mode): void {
  if (!local.target) { expanded = local.thread.id; return drawList() }
  send(local, mode).then(() => undefined, fail)
}

function workspaceLabel(w: Workspace): string {
  const server = overview?.servers.find((s) => s.id === w.serverId)?.name ?? ''
  return `${w.name} · ${w.executionHost === 'local' ? server : w.executionHost}`
}

function detail(local: Local): HTMLElement {
  const { thread } = local
  const result = h('div', { role: 'status' })
  const actions = h('div', { class: 'actions' })
  const turns = h('div', { class: 'turns' })
  const say = (text: string, bad = false) => result.replaceChildren(h('div', { class: bad ? 'note bad' : 'note' }, text))
  let busy = false
  let agents: string[] = []

  const go = async (mode: Mode, harness = '') => {
    busy = true
    say('Opening…')
    drawActions()
    try {
      say(await send(local, mode, harness))
    } catch (error) {
      say(message(error), true)
    }
    busy = false
    drawActions()
  }
  const choose = async (target: string) => {
    local.target = target
    agents = []
    advise()
    drawActions()
    const choice = overview?.workspaces.find((w) => keyOf(w) === target)
    if (!choice) return
    try {
      const found = await orca.plugin.request('agents.installed', { serverId: choice.serverId, workspaceId: choice.id })
      if (local.target !== target) return
      agents = found.filter((name) => name !== thread.harness)
      drawActions()
    } catch (error) {
      say(message(error), true)
    }
  }
  /** At most one thing to know before pressing Resume. */
  const advise = () => {
    const choice = overview?.workspaces.find((w) => keyOf(w) === local.target)
    const home = overview?.machines.find((m) => m.id === thread.hostId)?.serverId
    if (Date.now() - thread.updatedAt < RECENT) say('This thread may still be open. Fork it to be safe.')
    else if (choice && choice.serverId !== home) say('This moves the thread to another machine. Fork it to keep both copies separate.')
    else result.replaceChildren()
  }
  const drawActions = () => {
    const off = busy || !local.target
    const choice = overview?.workspaces.find((w) => keyOf(w) === local.target)
    actions.replaceChildren(
      h('div', { class: 'field' }, h('span', {}, 'Open in'),
        picker(choice ? workspaceLabel(choice) : 'Choose a workspace', () => (overview ? targets(thread, overview) : []).flatMap(
          ({ heading, workspaces }) => [{ heading }, ...workspaces.map((w) => ({
            label: heading === 'Suggested' ? workspaceLabel(w) : w.name, on: keyOf(w) === local.target, run: () => void choose(keyOf(w))
          }))]), 'Open in')),
      h('button', { class: 'button main', disabled: off, click: () => go('resume') }, icon('play'), 'Resume'),
      h('button', { class: 'button', disabled: off, title: 'Continue in a copy', click: () => go('fork') }, icon('branch'), 'Fork'),
      ...(agents.length ? [h('button', {
        class: 'button', disabled: off, title: 'Continue in another agent', ...opens(() => agents.map((name) => (
          { label: AGENT_NAMES[name] ?? name, icon: agentIcon(name), run: () => go('continue', name) })))
      }, 'Hand Off', icon('down'))] : [])
    )
  }

  const read = async (end: number | null) => {
    turns.replaceChildren(h('div', { class: 'muted' }, 'Loading transcript…'))
    try {
      const page: Page = await orca.plugin.request('thread.read', { id: thread.id, end }, { timeoutMs: 60_000 })
      const last = page.start + page.messages.length
      turns.replaceChildren(
        h('div', { class: 'pair' },
          h('span', { class: 'label' }, page.total ? `Transcript ${page.start + 1}–${last} of ${page.total}` : 'Nothing to read'),
          h('span', {},
            h('button', { class: 'ghost', disabled: page.start === 0, click: () => read(page.start) }, 'Earlier'),
            h('button', { class: 'ghost', disabled: last >= page.total, click: () => read(Math.min(last + 20, page.total)) }, 'Later'))),
        ...(page.sync === 'on' ? [] : [h('div', { class: 'note' }, 'This thread does not sync to your other machines.')]),
        ...page.messages.map((m) => h('div', { class: `said ${m.role}` },
          h('div', { class: 'label' }, m.role === 'user' ? 'You' : AGENT_NAMES[thread.harness] ?? 'Agent'),
          ...prose(m.text),
          m.tools.length > 0 && h('div', { class: 'num', style: 'margin-top: 4px' },
            `${m.tools.length} tool ${m.tools.length === 1 ? 'call' : 'calls'}: ${[...new Set(m.tools)].slice(0, 6).join(', ')}`)))
      )
    } catch (error) {
      turns.replaceChildren(h('div', { class: 'note bad' }, message(error)))
    }
  }
  void choose(local.target)
  void read(null)
  return h('div', { class: 'detail', click: (event: Event) => event.stopPropagation() },
    actions, h('div', { class: 'body' }, result,
      h('div', { class: 'muted cut', title: thread.cwd }, [thread.cwd ?? 'No folder recorded', thread.branch].filter(Boolean).join(' · ')), turns))
}
/** A long message starts clipped, so one prompt does not fill the panel. */
function prose(text: string): Child[] {
  if (!text) return []
  const long = text.length > 400 || text.split('\n').length > 8
  const body = h('p', { class: long ? 'clip' : '' }, marked(text))
  return [body, long && h('button', {
    class: 'ghost more muted',
    click: (event: Event) => { (event.currentTarget as HTMLElement).textContent = body.classList.toggle('clip') ? 'Show more' : 'Show less' }
  }, 'Show more')]
}
/** Bold and code only; everything else reads as written. */
function marked(text: string): Child[] {
  return text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/).map((part) =>
    part.startsWith('**') && part.length > 4 ? h('strong', {}, part.slice(2, -2))
      : part.startsWith('`') && part.length > 2 ? h('code', {}, part.slice(1, -1)) : part)
}

function draw(): void {
  drawHeader()
  drawStatus()
  drawList()
}

document.body.append(
  h('header', {}, title, scopes, h('div', { class: 'search' }, icon('search', 14, 'muted'), box, clear)),
  status, bar, alerts, list, footer
)
let workspace: string | undefined
orca.plugin.on('sync.changed', setSync)
orca.plugin.on('threads.changed', () => void load())
orca.on('workspace.changed', ({ context }) => {
  // Also fires for terminals opening and closing, which change nothing here. The first one counts:
  // the panel can open before Orca knows what is focused.
  const id = context?.workspaceId ?? ''
  if (workspace !== id) void load('focus')
  workspace = id
})
setInterval(() => { if (!menu) { drawStatus(); drawList() } }, 30_000)
draw()
void orca.storage.get('view').then((saved) => {
  view = { ...VIEW, ...(saved as Partial<View> | null) }
  void load('focus')
}, fail)
orca.plugin.request('sync.status').then(setSync, fail)
