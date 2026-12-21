import {
  cpSync,
  existsSync,
  lstatSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join, sep } from "node:path";
import { applyEdits, modify, parse, type ParseError } from "jsonc-parser";
import { parse as toml } from "smol-toml";

export const clients = {
  claude: { name: "Claude Code", dir: ".claude", config: ".mcp.json" },
  cursor: { name: "Cursor", dir: ".cursor", config: ".cursor/mcp.json" },
  codex: { name: "Codex", dir: ".agents", config: ".codex/config.toml" },
} as const;
export type Client = keyof typeof clients;
export const all = Object.keys(clients) as Client[];

// Only accept paths constructed here from fixed project-relative names.
export function checkPath(file: string) {
  let p = "";
  const parts = file.split(/[\\/]/);
  for (const [index, part] of parts.entries()) {
    p += (p ? sep : "") + part;
    const stat = lstatSync(p, { throwIfNoEntry: false });
    if (stat?.isSymbolicLink()) throw Error("Refusing to follow symlink " + p);
    if (stat && index < parts.length - 1 && !stat.isDirectory())
      throw Error("Expected directory " + p);
  }
}
export function skillTargets(client: Client) {
  const paths = [join(clients[client].dir, "skills", "frontend-chaos")];
  if (client === "claude") paths.push(join(".claude", "skills", "chaos"));
  return paths;
}
export function installSkill(root: string, target: string, strict: boolean) {
  checkPath(target);
  if (existsSync(target)) {
    if (strict) throw Error("Already exists: " + target);
    console.log("Kept " + target);
    return;
  }
  cpSync(join(root, "skills/frontend-chaos"), target, {
    recursive: true,
    force: false,
    errorOnExist: true,
  });
  if (target.endsWith(sep + "chaos")) {
    const file = join(target, "SKILL.md");
    writeFileSync(
      file,
      readFileSync(file, "utf8").replace(
        "name: frontend-chaos",
        "name: chaos\ndisable-model-invocation: true",
      ),
    );
  }
  console.log("Installed " + target);
}
export function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
export function readConfig(client: Client) {
  const file = clients[client].config;
  checkPath(file);
  const before = existsSync(file) ? readFileSync(file, "utf8") : undefined;

  if (client === "codex") {
    const current = toml(before ?? "").mcp_servers;
    if (current !== undefined && !record(current))
      throw Error("Invalid mcp_servers in " + file);
    return { file, before, servers: current };
  }
  const errors: ParseError[] = [];
  const source = before ?? "{}";
  const config: unknown = parse(source, errors, {
    allowTrailingComma: client === "cursor",
    disallowComments: client !== "cursor",
  });
  if (errors.length || !record(config))
    throw Error("Invalid configuration in " + file);
  const servers = config.mcpServers;
  if (servers !== undefined && !record(servers))
    throw Error("Invalid mcpServers in " + file);
  return { file, before, servers };
}
export function configuration(client: Client, origin: string) {
  const { file, before, servers } = readConfig(client);
  const source = before ?? "{}";
  const key = "frontend-chaos";
  const args = ["./node_modules/frontend-chaos/src/cli.js", "mcp"];
  if (client === "codex") {
    const current = servers;
    if (current && Object.hasOwn(current, key)) return;
    const after =
      (before ? before.trimEnd() + "\n\n" : "") +
      '[mcp_servers.frontend-chaos]\ncommand = "node"\nargs = ' +
      JSON.stringify(args) +
      "\nenv = { CHAOS_ORIGIN = " +
      JSON.stringify(origin) +
      " }\n";
    toml(after);
    return { file, before, after };
  }
  if (servers && Object.hasOwn(servers, key)) return;
  const entry = { command: "node", args, env: { CHAOS_ORIGIN: origin } };
  const edits = modify(source, ["mcpServers", key], entry, {
    formattingOptions: { insertSpaces: true, tabSize: 2 },
  });
  const after = applyEdits(source, edits).trimEnd() + "\n";
  if (client === "claude") JSON.parse(after);
  return { file, before, after };
}
