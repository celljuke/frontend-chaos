import { existsSync, readFileSync } from "node:fs";
import { parse, modify, applyEdits, type ParseError } from "jsonc-parser";
import { checkPath, record, type Client } from "./setup-files.js";
import type { Edit } from "./sync.js";

const modes = ["natural", "explicit", "automatic"] as const;
type Mode = (typeof modes)[number];
const ruleFile = ".cursor/rules/frontend-chaos.mdc";
const hookFile = ".cursor/hooks.json";
const command =
  "node ./node_modules/frontend-chaos/dist/packages/cli/src/cursor-hook.js";
const hooks = {
  afterFileEdit: { command: command + " edit" },
  stop: { command: command + " stop", loop_limit: 1 },
};
const approval = {
  current:
    "Testing alone does not authorize code changes or writes. When a result includes image lines, paste each one unchanged into the answer next to its finding. The user sees nothing from a file name alone.",
  // Installed by 1.1.0 to 1.3.0. Recognize it so an update can replace it.
  legacy:
    "Testing alone does not authorize code changes, writes or screenshots.",
};
function rule(mode: Mode, version: keyof typeof approval = "current") {
  const intent =
    mode === "explicit"
      ? "Use Frontend Chaos only when explicitly requested by name or via /chaos."
      : "For browser testing requests like “test the alerts page”, “check this screen on mobile”, “QA checkout”, or /chaos, use the frontend-chaos skill. Do not redirect unit tests, backend tests, or requests for a specific other tool.";
  return `---
description: Frontend Chaos browser testing (${mode})
alwaysApply: true
---
${intent}
During Frontend Chaos testing, resolve the local route and a visible readiness marker. Use chaos_catalog, chaos_plan, chaos_scan and chaos_investigate. For authorized protected routes use chaos_login if needed, wait for verification and retry once. Keep credentials in the browser. Report evidence and gaps. ${approval[version]}
`;
}
export function cursorMode(args: string[], selected: Client[]) {
  const flags = args.filter((a) => a.startsWith("--cursor-mode="));
  if (!flags.length) return;
  const mode = modes.find((m) => flags[0] === "--cursor-mode=" + m);
  if (flags.length !== 1 || !mode || !selected.includes("cursor"))
    throw Error(
      "Choose one --cursor-mode=natural|explicit|automatic with Cursor.",
    );
  return mode;
}
function read(file: string) {
  checkPath(file);
  return existsSync(file) ? readFileSync(file, "utf8") : undefined;
}
export function cursorSetup(requested?: Mode) {
  const edits: Edit[] = [];
  const before = read(ruleFile);
  const installed = before?.replaceAll("\r\n", "\n");
  const current = modes.find(
    (m) => rule(m) === installed || rule(m, "legacy") === installed,
  );
  const mode = requested ?? current ?? "natural";
  const custom = before !== undefined && !current;
  if (!custom && rule(mode) !== installed)
    edits.push({ file: ruleFile, before, after: rule(mode) });
  if (custom && requested)
    throw Error(
      "Customized " +
        ruleFile +
        " preserved. Review it before switching modes.",
    );
  const raw = read(hookFile);
  if (raw === undefined && mode !== "automatic") return { mode, custom, edits };
  let source = raw ?? '{\n  "version": 1,\n  "hooks": {}\n}\n';
  const errors: ParseError[] = [];
  const config: unknown = parse(source, errors, { allowTrailingComma: true });
  if (
    errors.length ||
    !record(config) ||
    config.version !== 1 ||
    !record(config.hooks)
  ) {
    if (
      mode === "automatic" ||
      current === "automatic" ||
      raw?.includes(command)
    )
      throw Error("Check " + hookFile + " before configuring Cursor hooks.");
    return { mode, custom, edits };
  }
  const change = (path: (string | number)[], value: unknown) => {
    source = applyEdits(
      source,
      modify(source, path, value, {
        formattingOptions: { insertSpaces: true, tabSize: 2 },
      }),
    );
  };
  for (const [event, entry] of Object.entries(hooks)) {
    const entries = config.hooks[event] ?? [];
    if (!Array.isArray(entries))
      throw Error("Expected a hook array for " + event);
    const matches = entries.flatMap((e, i) =>
      record(e) && e.command === entry.command ? [i] : [],
    );
    if (
      matches.some(
        (i) =>
          Object.keys(entries[i]).length !== Object.keys(entry).length ||
          Object.entries(entry).some(([k, v]) => entries[i][k] !== v),
      )
    )
      throw Error("Customized Frontend Chaos hook preserved in " + hookFile);
    if (custom) continue;
    if (mode === "automatic" && !matches.length)
      change(["hooks", event, -1], entry);
    for (const i of matches.slice(mode === "automatic" ? 1 : 0).reverse())
      change(["hooks", event, i], undefined);
  }
  if (source !== raw)
    edits.push({ file: hookFile, before: raw, after: source });
  return { mode, custom, edits };
}
