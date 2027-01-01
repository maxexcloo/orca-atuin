# Atuin Threads for Orca

<img src="assets/icon.png" alt="" width="96">

An [Orca](https://github.com/stablyai/orca) sidebar panel for the coding-agent threads
[Atuin](https://atuin.sh) captures, across this computer and your paired Orca servers.

- **Find** threads by workspace, by project on every server, or everywhere, with full-text search.
- **Read** what you and the agent said.
- **Resume** a thread on the server it ran on, or move it to another one.
- **Fork** it, or **hand it off** to another agent you have installed.
- **Sync** from the panel, the status bar or the command palette, or on a schedule.
- **Group and sort** by project or machine, date or length.

![Threads grouped by project in the Orca sidebar](assets/screenshot.png)

It follows the layout of Orca's own Agent Session History. Press a thread to open it in place.

## Requirements

- Orca 1.4.300 or later on the desktop.
- Atuin with thread capture on (`atuin threads setup`), on each machine you want threads from.
  Developed against Atuin 18.29.
- The same Atuin account on every machine, for threads to sync between them.

Paired servers do not need the plugin. It uses the `orca` command-line tool to reach them.

## Install

```sh
orca plugin install maxexcloo/orca-atuin
```

Orca lists the access the plugin asks for and prints the command that approves it. Its worker runs
outside Orca's sandbox with your account's access, because it runs `atuin` and `orca`.

## Good to Know

- **Machines:** Atuin knows machines only by id, so the plugin matches each one to the server whose
  folders its threads ran in. Correct a match in the sync strip,
  under Machines.
- **Moving a thread:** it syncs here, then runs `atuin sync` and `atuin threads resume` in a terminal
  on the other server. If the sync here fails, nothing opens.
- **Open threads:** the panel warns when a thread was active in the last two minutes. It cannot tell
  whether an agent on another machine still has it open.
- **Privacy:** the plugin sends nothing anywhere itself and stores only your machine matches, panel
  choices and settings. Atuin does the syncing.

## Develop

```sh
npm install
orca plugin dev watch . --check
```

See [AGENTS.md](AGENTS.md) for the checks.

## Licence

[AGPL-3.0](LICENSE). The turtle is from
[Lucide](https://lucide.dev) (ISC). The agent icons come from Orca ([MIT](assets/agents/LICENSE)) and remain their
owners' marks. The Geist font is under the [SIL Open Font License](assets/geist-LICENSE).
