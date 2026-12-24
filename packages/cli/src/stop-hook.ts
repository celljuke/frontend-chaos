// Optional hook for Claude Code and Codex. It remembers which files were already
// changed when a turn starts, and asks for a passing verify result when the turn
// ends with new UI changes. Only content hashes are stored.
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { checkPath } from "../../reporter/src/check-path.js";
import {
  hashFile,
  head,
  isUi,
  readChange,
} from "../../reporter/src/change.js";

// Ask a few times, then let the agent stop and tell the person instead.
const limit = 3;
type State = { base?: string; files: Record<string, string>; blocks: number };
type Result = {
  dir: string;
  verdict: string;
  finishedAt: string;
  files: Record<string, string>;
  inputs: Record<string, string>;
  items: { status: string; page?: string; title: string; reason?: string }[];
};
function latest(files: Record<string, string>) {
  if (!existsSync(".frontend-chaos")) return;
  const results = readdirSync(".frontend-chaos")
    .filter((name) => /^verify-[\w-]+$/.test(name))
    .flatMap((name) => {
      try {
        const file = ".frontend-chaos/" + name + "/result.json";
        checkPath(file);
        return [JSON.parse(readFileSync(file, "utf8")) as Result];
      } catch {
        return [];
      }
    })
    .sort((a, b) => b.finishedAt.localeCompare(a.finishedAt));
  // Results for other code, tests or settings do not count.
  return results.find(
    (r) =>
      Object.entries(files).every(([f, hash]) => r.files[f] === hash) &&
      Object.entries(r.inputs).every(([f, hash]) => hashFile(f) === hash),
  );
}
async function hook() {
  let raw = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) {
    raw += chunk;
    if (raw.length > 8 * 1024 * 1024) return;
  }
  const event = JSON.parse(raw);
  if (typeof event.session_id !== "string" || !event.session_id) return;
  if (process.env.CLAUDE_PROJECT_DIR) process.chdir(process.env.CLAUDE_PROJECT_DIR);
  const dir = ".frontend-chaos/turns";
  const file =
    dir +
    "/" +
    createHash("sha256").update(event.session_id).digest("hex") +
    ".json";
  checkPath(file);
  const write = (state: State) => {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(file + ".tmp", JSON.stringify(state), { mode: 0o600 });
    renameSync(file + ".tmp", file);
  };
  if (event.hook_event_name === "UserPromptSubmit") {
    const base = head();
    write({ base, files: readChange(base).files, blocks: 0 });
    return;
  }
  if (event.hook_event_name !== "Stop" || !existsSync(file)) return;
  const state = JSON.parse(readFileSync(file, "utf8")) as State;
  const now = readChange(state.base).files;
  // Restored files are back to a state from before this turn.
  const changed = Object.fromEntries(
    Object.entries(now).filter(
      ([f, hash]) => isUi(f) && state.files[f] !== hash,
    ),
  );
  if (!Object.keys(changed).length) return;
  const result = latest(changed);
  if (result?.verdict === "PASS") return;
  if (state.blocks >= limit)
    return {
      systemMessage:
        "Frontend Chaos: this turn ended without a PASS" +
        (result ? ". See " + result.dir + "/report.html" : "."),
    };
  write({ ...state, blocks: state.blocks + 1 });
  const open = result?.items
    .filter((i) => i.status === "broke" || i.status === "not-checked")
    .slice(0, 5)
    .map(
      (i) =>
        "- " +
        [i.page, i.title, i.reason].filter(Boolean).join(" · ").slice(0, 300),
    );
  return {
    decision: "block",
    reason: [
      result
        ? "The UI changes from this turn have the result " +
          result.verdict +
          ":"
        : "The UI changes from this turn have not been verified.",
      ...(open ?? []),
      "Call chaos_verify_change" +
        (state.base ? ' with base "' + state.base + '"' : "") +
        (result ? ' and rerun "' + result.dir + '"' : "") +
        ", or run npx frontend-chaos verify" +
        (state.base ? " --base=" + state.base : "") +
        ". Fix what broke in the app and supply what is missing. Never weaken a test or remove a check to get a PASS. If only the user can unblock it, for example to start the app, sign in or approve the checklist, say exactly what you need and stop.",
    ].join("\n"),
  };
}
hook()
  .catch(() => undefined)
  .then((result) => {
    if (result) console.log(JSON.stringify(result));
  });
