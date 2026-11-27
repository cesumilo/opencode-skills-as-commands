# opencode-skills-as-commands

Expose all OpenCode skills as slash commands in the TUI autocomplete — no file duplication, no manual sync.

## What it does

Reads the skills that OpenCode discovers and registers each valid `SKILL.md` as a slash command through the V2 `command` transform. Skills then appear in `/` autocomplete alongside built-in commands.

Command arguments follow OpenCode command templates: `$ARGUMENTS` inserts the full argument string, `$1`, `$2`, and higher insert positional arguments, and unplaced arguments are appended after a blank line.

## Install

Add to your `opencode.json`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["github:cesumilo/opencode-skills-as-commands"]
}
```

OpenCode installs it automatically on next startup. You can also run:

```sh
opencode plugin add github:cesumilo/opencode-skills-as-commands
```

## Upgrade from V1

V2 uses a different plugin API, so version 2 of this plugin does not load in OpenCode 1. If you still run V1, pin version 1:

```json
{
  "plugin": ["opencode-skills-as-commands@1"]
}
```

## How it works

1. Scans the standard skill directories, including `.opencode/skill/`, `.opencode/skills/`, `~/.config/opencode/skill/`, `~/.config/opencode/skills/`, `.claude/skills/`, `~/.claude/skills/`, `.agents/skills/`, and `~/.agents/skills/`
2. Merges skills from OpenCode's registry when they are available
3. Uses the skill ID as the command name and its description in the command list
4. Expands command arguments and submits the skill body as the prompt

The directories are scanned directly because the skill registry may not be populated yet when a plugin starts.

## Requirements

- OpenCode 2.0+
- Skills must have a `description` in their `SKILL.md` frontmatter

## Development

```bash
bun install          # install dependencies
bun test             # run tests
bun prettier .       # format
bun eslint .         # lint
```

Pre-commit hooks run format check, lint, and tests on every commit:

```bash
pre-commit install
```

CI runs the same checks on every push and pull request via GitHub Actions.
