import { existsSync, readFileSync } from "node:fs";
import { applyEdits, modify, parse, type ParseError } from "jsonc-parser";
import { checkPath, record, type Client } from "./setup-files.js";
import type { Edit } from "./sync.js";

const script = "node_modules/frontend-chaos/dist/packages/cli/src/stop-hook.js";
const targets = {
  claude: {
    file: ".claude/settings.json",
    command: 'node "$CLAUDE_PROJECT_DIR/' + script + '"',
  },
  codex: { file: ".codex/hooks.json", command: "node ./" + script },
} as const;
const events = ["UserPromptSubmit", "Stop"] as const;

export function stopHookMode(args: string[], selected: Client[]) {
  const flags = args.filter((a) => a.startsWith("--stop-hook"));
  if (!flags.length) return;
  const mode = flags[0].slice("--stop-hook=".length);
  if (
    flags.length !== 1 ||
    !["on", "off"].includes(mode) ||
    !selected.some((c) => c in targets)
  )
    throw Error("Choose --stop-hook=on or off with Claude Code or Codex.");
  return mode as "on" | "off";
}
export function stopHookSetup(client: Client, mode: "on" | "off"): Edit[] {
  if (client === "cursor") return [];
  const { file, command } = targets[client];
  checkPath(file);
  const before = existsSync(file) ? readFileSync(file, "utf8") : undefined;
  if (before === undefined && mode === "off") return [];
  let source = before ?? "{}\n";
  const errors: ParseError[] = [];
  const config: unknown = parse(source, errors, { allowTrailingComma: true });
  if (
    errors.length ||
    !record(config) ||
    (config.hooks !== undefined && !record(config.hooks))
  )
    throw Error("Check " + file + " before changing hooks.");
  const change = (path: (string | number)[], value: unknown) => {
    source = applyEdits(
      source,
      modify(source, path, value, {
        isArrayInsertion: path.at(-1) === -1,
        formattingOptions: { insertSpaces: true, tabSize: 2 },
      }),
    );
  };
  for (const event of events) {
    const groups = (config.hooks as Record<string, unknown> | undefined)?.[
      event
    ];
    if (groups !== undefined && !Array.isArray(groups))
      throw Error("Expected a hook array for " + event + " in " + file);
    const own = (groups ?? []).flatMap((g, i) =>
      record(g) &&
      Array.isArray(g.hooks) &&
      g.hooks.some((h) => record(h) && h.command === command)
        ? [{ i, alone: g.hooks.length === 1 }]
        : [],
    );
    if (mode === "on") {
      if (own.length) continue;
      const group = { hooks: [{ type: "command", command, timeout: 30 }] };
      if (groups) change(["hooks", event, -1], group);
      else change(["hooks", event], [group]);
    } else
      for (const { i, alone } of own.reverse()) {
        if (!alone)
          throw Error(
            "Customized hook preserved in " + file + ". Edit it by hand.",
          );
        change(["hooks", event, i], undefined);
      }
  }
  return source === before ? [] : [{ file, before, after: source }];
}
