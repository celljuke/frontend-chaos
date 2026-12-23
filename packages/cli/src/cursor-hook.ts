// Cursor sends the event over stdin. Never persist the path, edits or transcript.
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync, unlinkSync } from "node:fs";
import { relative, isAbsolute, sep } from "node:path";
import { checkPath } from "../../reporter/src/check-path.js";

async function hook() {
  let raw = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) {
    raw += chunk;
    if (raw.length > 8 * 1024 * 1024) return;
  }
  const event = JSON.parse(raw);
  const { conversation_id, generation_id, file_path } = event;
  if (
    ![conversation_id, generation_id].every(
      (s) => typeof s === "string" && s.length > 0,
    )
  )
    return;
  const id = createHash("sha256")
    .update(JSON.stringify([conversation_id, generation_id]))
    .digest("hex");
  const dir = ".frontend-chaos/cursor";
  const marker = dir + "/" + id;
  checkPath(marker);
  if (
    process.argv[2] === "edit" &&
    event.hook_event_name === "afterFileEdit" &&
    typeof file_path === "string"
  ) {
    const path = relative(process.cwd(), file_path).split(sep).join("/");
    if (
      isAbsolute(path) ||
      /^(\.\.\/)|(^|\/)(node_modules|dist|coverage|build|tests?|__tests__|server|api|backend|\.\w+)(\/|$)|\.(test|spec|stories|config|d)\./i.test(
        path,
      )
    )
      return;
    if (
      !/\.(jsx|tsx|vue|svelte|astro|html|css|scss|sass|less)$/i.test(path) &&
      !/(^|\/)(components|pages|views|routes|ui|app|hooks|frontend)\/.*\.[jt]s$/i.test(
        path,
      )
    )
      return;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(marker, "", { flag: "wx", mode: 0o600 });
  } else if (process.argv[2] === "stop" && event.hook_event_name === "stop") {
    unlinkSync(marker);
    if (event.status === "completed" && (event.loop_count ?? 0) === 0)
      return {
        followup_message:
          "Use the frontend-chaos skill to verify the affected local UI once. Reuse checks already run after the last edit. Respect user opt-outs. Do not edit files, capture screenshots, sign in or perform writes without authorization. Report findings or why verification could not run, then stop.",
      };
  }
}
hook()
  .catch(() => undefined)
  .then((result) => console.log(JSON.stringify(result ?? {})));
