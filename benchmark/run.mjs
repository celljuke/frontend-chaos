// Runs verify on every benchmark page and writes what it caught and missed.
// Usage: node benchmark/run.mjs [filter] [--jobs=4] [--save]
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { bugs, serve } from "./apps.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const jobs = Number(args.find((a) => a.startsWith("--jobs="))?.slice(7) ?? 4);
const filter = args.find((a) => !a.startsWith("--")) ?? "";
const chosen = bugs.filter((b) => b.id.includes(filter));
const version = JSON.parse(
  readFileSync(join(root, "package.json"), "utf8"),
).version;

const { origin, close } = await serve();
const verify = (path) =>
  new Promise((done) => {
    // An empty folder, so that nothing but the page shapes the result.
    const cwd = mkdtempSync(join(tmpdir(), "fc-benchmark-"));
    writeFileSync(
      join(cwd, "frontend-chaos.config.ts"),
      "export default " +
        JSON.stringify({ origin, postReads: ["/api/users/search"] }),
    );
    execFile(
      process.execPath,
      [join(root, "src/cli.js"), "verify", path, "--strict", "--json"],
      { cwd, encoding: "utf8", maxBuffer: 1e7 },
      (_error, stdout, stderr) => {
        rmSync(cwd, { recursive: true, force: true });
        try {
          done(JSON.parse(stdout));
        } catch {
          done({ verdict: "ERROR", items: [], error: stderr.slice(0, 500) });
        }
      },
    );
  });
const pick = (result, status) =>
  result.items
    // The folder has no Git history on purpose.
    .filter((i) => i.status === status && i.id !== "change#git")
    .map((i) => ({
      check: i.id.split("#")[1],
      title: i.title,
      reason: i.reason,
    }));
const results = [];
const queue = [...chosen];
await Promise.all(
  Array.from({ length: jobs }, async () => {
    for (let item; (item = queue.shift());) {
      const broken = await verify("/" + item.id + "/broken");
      const fixed = await verify("/" + item.id + "/fixed");
      const alarms = pick(fixed, "broke");
      // A finding that the fixed page also has is not about the planted bug.
      const found = pick(broken, "broke").filter(
        (f) => !alarms.some((a) => a.check === f.check),
      );
      results.push({
        id: item.id,
        bug: item.bug,
        caught: found.length > 0,
        falseAlarm: alarms.length > 0,
        broken: {
          verdict: broken.verdict,
          found,
          open: pick(broken, "not-checked"),
          hints: pick(broken, "look-at"),
          error: broken.error,
        },
        fixed: {
          verdict: fixed.verdict,
          found: alarms,
          open: pick(fixed, "not-checked"),
          hints: pick(fixed, "look-at"),
          error: fixed.error,
        },
      });
      console.error(
        (found.length ? "caught " : "missed ") +
          item.id +
          (alarms.length ? " · FALSE ALARM" : "") +
          " · fixed " +
          fixed.verdict,
      );
    }
  }),
);
close();
results.sort(
  (a, b) =>
    chosen.findIndex((c) => c.id === a.id) -
    chosen.findIndex((c) => c.id === b.id),
);
const count = (f) => results.filter(f).length;
const summary = {
  version,
  bugs: results.length,
  caught: count((r) => r.caught),
  missed: count((r) => !r.caught),
  falseAlarms: count((r) => r.falseAlarm),
  fixedPassed: count((r) => r.fixed.verdict === "PASS"),
};
console.log(
  JSON.stringify(
    args.includes("--save") ? summary : { summary, results },
    null,
    2,
  ),
);
if (args.includes("--save")) {
  writeFileSync(
    join(root, "benchmark/results.json"),
    JSON.stringify({ summary, results }, null, 2) + "\n",
  );
  const row = (r) =>
    `| ${r.id} | ${r.bug} | ${r.caught ? "Caught" : "**Missed**"} | ${r.falseAlarm ? "**False alarm**" : r.fixed.verdict} |`;
  writeFileSync(
    join(root, "benchmark/results.md"),
    `# Benchmark results

Frontend Chaos ${version} caught ${summary.caught} of ${summary.bugs} planted bugs and missed ${summary.missed}. It reported a problem on ${summary.falseAlarms} of the ${summary.bugs} fixed pages.

| Page | Planted bug | Broken page | Fixed page |
| --- | --- | --- | --- |
${results.map(row).join("\n")}

This file is written by \`node benchmark/run.mjs --save\`. Every finding is in [results.json](results.json).
`,
  );
}
