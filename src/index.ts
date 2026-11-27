import { Plugin } from "@opencode/plugin";
import { NodeFileSystem, type FileSystem } from "./file-system";
import { scanDir, SKILL_PATHS, type CommandMap } from "./scanner";

export const PLUGIN_ID = "opencode-skills-as-commands";

interface SkillLike {
  id?: string;
  name?: string;
  description?: string;
  content: string;
}

/**
 * Turns OpenCode skill definitions into command templates. The skill ID is
 * used as the command name so it stays stable when the display name changes.
 */
export function commandsFromSkills(skills: readonly SkillLike[]): CommandMap {
  const commands: CommandMap = {};

  for (const skill of skills) {
    const name = skill.id || skill.name;
    if (!name || !skill.description) continue;

    commands[name] = {
      template: skill.content.trim(),
      description: skill.description,
    };
  }

  return commands;
}

function skillListEntries(result: unknown): readonly SkillLike[] {
  if (Array.isArray(result)) return result as readonly SkillLike[];

  if (result && typeof result === "object") {
    const data = (result as { data?: unknown }).data;
    if (Array.isArray(data)) return data as readonly SkillLike[];
  }

  return [];
}

async function discoverCommands(
  ctx: Plugin.Context,
  fs: FileSystem,
): Promise<CommandMap> {
  const results = await Promise.all(
    SKILL_PATHS(ctx.location.directory).map((base) => scanDir(base, fs)),
  );
  const scanned = Object.assign({}, ...results);

  // The skill registry may still be empty during setup, so scan the standard
  // directories first and merge registry entries when they are available.
  if (typeof ctx.skill?.list === "function") {
    try {
      const registered = commandsFromSkills(
        skillListEntries(await ctx.skill.list()),
      );
      return { ...scanned, ...registered };
    } catch {
      // Direct filesystem discovery is enough.
    }
  }

  return scanned;
}

/**
 * Parses a command argument string into positional arguments. Single and
 * double quotes group words and are removed, matching OpenCode command
 * templates.
 */
export function parseArguments(input: string): string[] {
  const args: string[] = [];
  let current = "";
  let quote: '"' | "'" | undefined;
  let hasToken = false;

  for (const char of input) {
    if (quote) {
      if (char === quote) quote = undefined;
      else current += char;
      continue;
    }

    if (char === '"' || char === "'") {
      quote = char;
      hasToken = true;
      continue;
    }

    if (/\s/.test(char)) {
      if (hasToken) {
        args.push(current);
        current = "";
        hasToken = false;
      }
      continue;
    }

    current += char;
    hasToken = true;
  }

  if (hasToken) args.push(current);
  return args;
}

/**
 * Expands `$ARGUMENTS` and `$1`, `$2`, ... placeholders in a command
 * template. When the template has no placeholders, non-empty arguments are
 * appended after a blank line.
 */
export function expandTemplate(template: string, rawArguments: string): string {
  const args = parseArguments(rawArguments);
  const hasArguments = template.includes("$ARGUMENTS");
  const positions = [...template.matchAll(/\$(\d+)/g)].map((match) =>
    Number(match[1]),
  );
  const highest = positions.length > 0 ? Math.max(...positions) : undefined;

  let result = template.replaceAll("$ARGUMENTS", rawArguments.trim());

  if (highest !== undefined) {
    result = result.replace(/\$(\d+)/g, (placeholder, digits: string) => {
      const index = Number(digits);
      if (index < 1) return placeholder;

      const start = index - 1;
      if (start >= args.length) return "";

      const end = index === highest ? args.length : start + 1;
      return args.slice(start, end).join(" ");
    });
  }

  if (!hasArguments && highest === undefined && rawArguments.trim()) {
    result = `${result.trimEnd()}\n\n${rawArguments.trim()}`;
  }

  return result;
}

/**
 * Creates the plugin definition. The filesystem is injectable for tests; V2
 * normally reads skills from OpenCode's skill registry.
 */
export function createSkillsAsCommands({
  fs = new NodeFileSystem(),
}: {
  fs?: FileSystem;
} = {}) {
  return Plugin.define({
    id: PLUGIN_ID,
    async setup(ctx) {
      const commands = await discoverCommands(ctx, fs);

      await ctx.command.transform((editor) => {
        for (const [name, command] of Object.entries(commands)) {
          editor.add({
            name,
            description: command.description,
            async execute({ sessionID, prompt, delivery }) {
              await ctx.session.prompt({
                ...prompt,
                sessionID,
                text: expandTemplate(command.template, prompt.text),
                delivery,
              });
            },
          });
        }
      });
    },
  });
}

export const SkillsAsCommands = createSkillsAsCommands();

export default SkillsAsCommands;
