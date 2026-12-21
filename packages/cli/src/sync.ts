import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  readFileSync,
  readdirSync,
  lstatSync,
  mkdirSync,
  writeFileSync,
  renameSync,
  unlinkSync,
} from "node:fs";
import { dirname, join, sep } from "node:path";
import { checkPath } from "./setup-files.js";
import { history } from "./history.js";

export type Edit = { file: string; before?: string; after: string };
const aliasHeader = "name: chaos\ndisable-model-invocation: true";
const normalHeader = "name: frontend-chaos";
function collect(dir: string, relative = ""): string[] {
  return readdirSync(join(dir, relative), { withFileTypes: true }).flatMap(
    (entry) => {
      const name = relative ? relative + "/" + entry.name : entry.name;
      if (entry.isDirectory()) return collect(dir, name);
      if (!entry.isFile()) throw Error("Invalid skill resource " + name);
      return [name];
    },
  );
}
export function inspectSkill(root: string, target: string) {
  const source = join(root, "skills/frontend-chaos");
  const alias = target.endsWith(sep + "chaos");
  const edits: Edit[] = [];
  const custom: string[] = [];
  checkPath(target);
  const installed = existsSync(target);
  for (const name of collect(source)) {
    const file = join(target, name);
    checkPath(file);
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (stat && !stat.isFile())
      throw Error("Expected a regular file at " + file);
    const before = stat ? readFileSync(file, "utf8") : undefined;
    const original = readFileSync(join(source, name), "utf8");
    const shortcut = alias && name === "SKILL.md";
    const after = shortcut
      ? original.replace(normalHeader, aliasHeader)
      : original;
    const normalized = before?.replaceAll("\r\n", "\n");
    if (normalized === after.replaceAll("\r\n", "\n")) continue;
    if (normalized !== undefined) {
      const canonical = shortcut
        ? normalized.replace(aliasHeader, normalHeader)
        : normalized;
      const digest = createHash("sha256").update(canonical).digest("hex");
      if (
        (shortcut && !normalized.includes(aliasHeader)) ||
        !history[name]?.includes(digest)
      ) {
        custom.push(file);
        continue;
      }
    }
    edits.push({ file, before, after });
  }
  // A conflicting shortcut or customized skill may belong to another tool.
  if (custom.includes(join(target, "SKILL.md"))) edits.length = 0;
  return { installed, custom, edits };
}
export function apply(edits: Edit[]) {
  for (const { file, before, after } of edits) {
    checkPath(file);
    mkdirSync(dirname(file), { recursive: true });
    if (before === undefined) {
      writeFileSync(file, after, { flag: "wx" });
      continue;
    }
    const tmp = file + "." + randomUUID() + ".tmp";
    writeFileSync(tmp, after, {
      flag: "wx",
      mode: lstatSync(file).mode & 0o777,
    });
    try {
      checkPath(file);
      if (readFileSync(file, "utf8") !== before)
        throw Error("File changed during update: " + file);
      renameSync(tmp, file);
    } finally {
      if (existsSync(tmp)) unlinkSync(tmp);
    }
  }
}
