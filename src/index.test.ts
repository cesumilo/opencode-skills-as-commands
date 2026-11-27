import { describe, it, expect } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Plugin } from "@opencode/plugin";
import {
  commandsFromSkills,
  createSkillsAsCommands,
  expandTemplate,
  parseArguments,
  PLUGIN_ID,
  SkillsAsCommands,
} from "../src/index";
import type { FileSystem } from "../src/file-system";

const emptyFileSystem: FileSystem = {
  async readdir() {
    throw new Error("ENOENT");
  },
  async readFile() {
    throw new Error("ENOENT");
  },
  async access() {
    throw new Error("ENOENT");
  },
};

async function setup(ctx: Plugin.Context): Promise<void> {
  await createSkillsAsCommands({ fs: emptyFileSystem }).setup(ctx);
}

interface SkillInput {
  id?: string;
  name?: string;
  description?: string;
  content: string;
}

interface CommandInvocation {
  sessionID: string;
  prompt: {
    text: string;
    files?: readonly unknown[];
    skills?: readonly unknown[];
  };
  delivery: "steer" | "queue";
}

interface RegisteredCommand {
  name: string;
  description?: string;
  execute: (input: CommandInvocation) => Promise<void>;
}

type PromptSubmission = CommandInvocation["prompt"] & {
  sessionID: string;
  delivery: "steer" | "queue";
};

function createContext({
  skills,
  listResult,
  listError,
  directory = "/fake",
}: {
  skills?: readonly SkillInput[];
  listResult?: unknown;
  listError?: boolean;
  directory?: string;
} = {}) {
  const commands = new Map<string, RegisteredCommand>();
  const prompts: PromptSubmission[] = [];

  const ctx = {
    location: {
      directory,
      project: { id: "fake", directory, canonical: directory },
    },
    options: {},
    skill: {
      async list() {
        if (listError) throw new Error("skill registry unavailable");
        if (listResult !== undefined) return listResult;
        return { location: { directory }, data: skills ?? [] };
      },
    },
    command: {
      async transform(
        callback: (editor: { add(command: RegisteredCommand): void }) => void,
      ) {
        callback({
          add: (command) => {
            commands.set(command.name, command);
          },
        });
        return { dispose: async () => {} };
      },
      async reload() {},
    },
    session: {
      async prompt(input: PromptSubmission) {
        prompts.push(input);
      },
    },
  };

  return {
    ctx: ctx as unknown as Plugin.Context,
    commands,
    prompts,
  };
}

describe("SkillsAsCommands", () => {
  it("exports a V2 plugin definition", () => {
    expect(SkillsAsCommands.id).toBe(PLUGIN_ID);
    expect(typeof SkillsAsCommands.setup).toBe("function");
  });

  it("registers every skill from the skill registry as a command", async () => {
    const { ctx, commands } = createContext({
      skills: [
        {
          id: "code-review",
          name: "Code Review",
          description: "Review code changes",
          content: "## Instructions\n\nReview the diff.",
        },
        {
          id: "tdd",
          name: "TDD",
          description: "Test-driven development",
          content: "Write tests first.",
        },
      ],
    });

    await setup(ctx);

    expect([...commands.keys()].sort()).toEqual(["code-review", "tdd"]);
    expect(commands.get("code-review")).toMatchObject({
      name: "code-review",
      description: "Review code changes",
    });
  });

  it("submits the skill body to the invoking session", async () => {
    const { ctx, commands, prompts } = createContext({
      skills: [
        {
          id: "code-review",
          name: "Code Review",
          description: "Review code changes",
          content: "Review the diff.",
        },
      ],
    });

    await setup(ctx);
    const files = [{ uri: "file:///project/src/auth.ts" }];
    const skills = [{ id: "related-skill" }];

    await commands.get("code-review")?.execute({
      sessionID: "session-1",
      prompt: { text: "src/auth.ts", files, skills },
      delivery: "queue",
    });

    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toEqual({
      text: "Review the diff.\n\nsrc/auth.ts",
      sessionID: "session-1",
      delivery: "queue",
      files,
      skills,
    });
  });

  it("accepts the skill registry's bare array form", async () => {
    const { ctx, commands } = createContext({
      listResult: [
        {
          id: "from-array",
          description: "Bare array result",
          content: "Body.",
        },
      ],
    });

    await setup(ctx);

    expect([...commands.keys()]).toEqual(["from-array"]);
  });

  it("skips skills without a description", () => {
    const commands = commandsFromSkills([
      { id: "no-description", content: "Body." },
      { id: "valid", description: "Has one", content: "Body." },
    ]);

    expect(Object.keys(commands)).toEqual(["valid"]);
  });

  it("falls back to filesystem discovery and uses the directory as the command name", async () => {
    const directory = await mkdtemp(join(tmpdir(), "skills-as-commands-"));
    const skillDirectory = join(directory, ".opencode/skills/fallback-skill");
    await mkdir(skillDirectory, { recursive: true });
    await writeFile(
      join(skillDirectory, "SKILL.md"),
      [
        "---",
        "description: Found on disk",
        "---",
        "",
        "Use the fallback path.",
      ].join("\n"),
      "utf-8",
    );

    try {
      const { ctx, commands } = createContext({ listError: true, directory });
      const plugin = createSkillsAsCommands();
      await plugin.setup(ctx);

      expect(commands.get("fallback-skill")).toMatchObject({
        name: "fallback-skill",
        description: "Found on disk",
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe("expandTemplate", () => {
  it("replaces $ARGUMENTS with the complete argument string", () => {
    expect(
      expandTemplate(
        "Review $ARGUMENTS for bugs.",
        'src/auth.ts "error handling"',
      ),
    ).toBe('Review src/auth.ts "error handling" for bugs.');
  });

  it("replaces positional placeholders and lets the highest consume the rest", () => {
    expect(
      expandTemplate("Check $1 then $2.", 'src/auth.ts "error handling"'),
    ).toBe("Check src/auth.ts then error handling.");
    expect(expandTemplate("Check $1.", "a b c")).toBe("Check a b c.");
  });

  it("uses an empty string for missing positional arguments", () => {
    expect(expandTemplate("Check $2.", "only-one")).toBe("Check .");
  });

  it("appends arguments when the template has no placeholder", () => {
    expect(expandTemplate("Explain this.", "src/cache.ts")).toBe(
      "Explain this.\n\nsrc/cache.ts",
    );
  });

  it("leaves the template unchanged when there are no arguments", () => {
    expect(expandTemplate("Explain this.", "  ")).toBe("Explain this.");
  });
});

describe("parseArguments", () => {
  it("groups quoted words and removes the quotes", () => {
    expect(
      parseArguments("src/auth.ts \"error handling\" 'and tests'"),
    ).toEqual(["src/auth.ts", "error handling", "and tests"]);
  });

  it("keeps an explicitly empty quoted argument", () => {
    expect(parseArguments('first "" third')).toEqual(["first", "", "third"]);
  });
});
