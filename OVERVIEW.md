Session Titles (Chinese) gives every new Paseo session a short Chinese title and keeps the
sidebar workspace name in sync with it.

Paseo titles a new agent with the first line of your prompt, cut at 60 characters, and titles a
new local workspace with its git branch. Long prompts appear truncated mid-sentence, and several
workspaces in one repository all read `main`. This plugin replaces both names with a generated
title of at most 14 characters.

## How it works

After an interactive agent completes its first turn, the plugin reads the first user message,
asks a model for a title of 8–14 characters, renames the agent, and renames its workspace when
that workspace still carries a default title: empty, a branch name such as `main`, or a
directory name.

It skips subagents, background agents, sessions that were renamed by hand, and sessions it has
already titled. Each session is titled once; later turns do not touch the name. Existing sessions
are titled after their next completed turn, and history is never rewritten.

## Setup

Nothing to configure: the plugin uses a model that is already available to the daemon. The title
helper takes the first of these:

1. the first entry under Settings → Host → Metadata;
2. the session's own provider and model.

Setting a fast, inexpensive model under Host → Metadata keeps title generation cheap. The
`SESSION_TITLE_MODEL` environment variable on the daemon overrides both, as `provider/model`.

Requires Paseo 0.17.4 or later and the `paseo` command on the daemon's `PATH` (override with
`PASEO_BIN`). Server-side only; macOS, Linux and Windows daemons are supported, and macOS with
the `opencode` provider is what has been tested.

## What it reads and writes

Up to 600 characters of the session's first user message are sent to the selected model
provider to produce a title, so each new session costs one small model request. The plugin also
creates a hidden helper agent per title and archives it immediately.

The plugin writes two values: the generated title on the agent, and the same title on its
workspace metadata. It stores nothing else and makes no network requests of its own.

Titles generated from a session are not a substitute for sensitive data handling: text you paste
into a prompt is sent to the provider, exactly as the session's own prompts are.
