# paseo-session-titles

A Paseo plugin that gives every new session a short title **in the session's own language**, and
keeps the sidebar workspace name in sync with it.

[中文说明](README.md)

## Why

Paseo names things with whatever it has at hand:

- **Agent (chat) title**: the first line of your prompt, whitespace-collapsed and cut at 60
  characters. A long prompt is truncated mid-sentence.
- **Workspace title**: the git branch of a local workspace, so every workspace opened in the same
  repository reads `main`.

The sidebar lists workspaces, so a dozen sessions in one repository look identical until you
rename each one by hand. This plugin replaces both names with a generated short title: a Chinese
prompt gets a Chinese title (at most 14 characters), an English prompt gets an English one (at
most 8 words), and other languages work the same way.

## Install

```sh
paseo plugin add git:starCarlos/paseo-session-title-cn
```

Plugins must be enabled on the daemon. A missing `pluginsEnabled` in `config.json` means off:

```sh
paseo daemon config set pluginsEnabled true
```

Server-side only: no client UI, nothing to click. It runs on the daemon host.

## How it works

On `agent.turn.after`, for the first completed turn of an interactive agent:

1. Read the first `user_message` from the agent timeline (tail page of 100 entries); fall back to
   the agent title when the timeline read fails.
2. Skip if the agent is a subagent (`parentAgentId`), a background agent, already titled by this
   plugin (agent metadata `session-titles.title`), or renamed by hand — the current title must
   still equal Paseo's derived first line, or the title this plugin wrote earlier.
3. Create a hidden helper agent (`background: true`, `autoArchive: true`) with a title prompt, and
   wait for it to finish.
4. Rename with `paseo agent update <id> --name <title>`. Paseo's SDK has no agent rename call, so
   the CLI does it; `PASEO_BIN` overrides the binary.
5. If the workspace title is still a default (empty, a branch name such as `main`, or the directory
   name) or the one this plugin wrote, rename it too with `workspaces.ref(id).setTitle()`.

Agent and workspace titles stay identical, so a sidebar row and the chat inside it read the same.

## Choosing the model

The helper agent uses the first available of:

1. `SESSION_TITLE_MODEL` on the daemon environment, written as `provider/model`
   (`opencode/other-llm/deepseek-v4.1-flash`, `codex/gpt-6.3-astra`, …);
2. the first entry of **Settings → Host → Metadata** (`metadataGeneration.providers`);
3. the session's own provider and model.

Path 2 is the one to use permanently: point Metadata at a fast, cheap model and titles cost
almost nothing. Path 3 means a session on an expensive model pays for its own title once.

## Environment

| Variable | Meaning |
| --- | --- |
| `SESSION_TITLE_MODEL` | `provider/model` for the title helper; overrides Metadata and the session model |
| `PASEO_BIN` | Path to the `paseo` binary when it is not on the daemon's `PATH` |

## What it writes

- the generated title on the agent, plus `session-titles.title` in its metadata;
- the same title on the workspace, plus `session-titles.workspaceTitle` in its metadata.

Nothing else. No files, no network requests of its own, no state outside Paseo's own storage.

## Limitations

- **New sessions only.** An existing session is titled after its next completed turn; history is
  never rewritten in bulk.
- **One title per session.** Later turns do not update the name, even when the topic drifts.
- **The built-in generator can win.** Paseo titles a workspace when it is created. If that write
  lands after this plugin's, the workspace keeps its English generated name. English workspace
  titles are never overwritten on purpose: they are indistinguishable from a manual rename.
- **Each new session costs one small model request**, and creates one hidden helper agent that
  archives itself.
- **Length is a hard clamp.** Chinese titles are cut at 14 characters, Latin ones at 60
  characters; the prompt is not retried.
- **Provider coverage is thin.** Tested on macOS with `opencode`. The hooks are
  provider-independent, but `claude`, `codex` and ACP-based providers have not been exercised.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Nothing happens at all | `paseo plugin ls` shows `running`? `pluginsEnabled: true`? |
| `plugin logs` shows nothing per turn | The agent may be a subagent or background agent; both are skipped |
| Agent renamed, workspace not | The workspace was renamed by hand or by Paseo; defaults are the only ones replaced |
| `Expected config.provider in "provider/model" format` | `SESSION_TITLE_MODEL` missing the model part |
| `spawn paseo ENOENT` | `paseo` is not on the daemon's `PATH`; set `PASEO_BIN` |

Logs: `paseo plugin logs session-titles`.

## Development

Paseo compiles TypeScript at load, so there is no build step.

```sh
git clone https://github.com/starCarlos/paseo-session-title-cn
cd paseo-session-title-cn
paseo plugin add .            # install the checkout as a directory plugin
paseo plugin reload session-titles
paseo plugin logs session-titles
```

Edits require a reload. A daemon restart reopens open agents before their next prompt, so hook
changes apply without restarting the client.

Useful shapes, learned the hard way:

- hook handlers are `(payload, context)`; `context.paseo` is the daemon client;
- timeline entries are `{ item: { type, text }, timestamp, … }`, not a flat `{ type, text }`;
- `waitForFinish` resolves with `status: "idle"` on success (not `"completed"`) and carries
  `lastMessage`, which saves a second timeline read;
- the `update_agent` tool requires an explicit `agentId`; there is no "current agent" default.

## License

MIT
