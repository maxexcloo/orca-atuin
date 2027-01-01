# AGENTS.md

An Orca plugin for Atuin Threads: `src/panel.ts` draws, `src/worker.ts` acts,
`src/protocol.ts` is the contract between them.

## Checks

- `npm install && orca plugin types .` once, then `npx tsc -p .`,
  `orca plugin test .` and `orca plugin check .`.
- CI runs only `npm test`: the other tests need the kit that ships with Orca.

## Invariants

- Paired Orca servers may be headless and unable to load plugins. Reach them only
  through `orca --environment` from this machine's worker.
- Resume commands are typed into a shell, perhaps on another machine. Build them
  only with `resumeArgs`, which checks every value.
- `atuin threads resume --print` restores thread files, so never use it as a
  preview.
- Sync before opening a thread on another machine, and stop if the sync fails.
- One unreachable server must not hide the others.
- The panel matches Orca's Agent Session History. Style it with `--orca-*` colours
  and look at `orca plugin shot` after a change: `plugin check` does not draw it.
- Thread text reaches the page only as text nodes, never as HTML.
- Never log or store transcript text.
- No symlinks in this repository: Orca refuses to install a plugin that has one.
