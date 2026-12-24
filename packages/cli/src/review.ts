import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { join, basename, dirname } from "node:path";
import {
  scan,
  readProject,
  readableScan,
  save,
  json,
} from "@frontend-chaos/reporter";
import { scanProgress } from "./scan.js";
import { chromium } from "playwright";

export function changedRoutes() {
  const git = (...args: string[]) =>
    execFileSync("git", args, { encoding: "utf8" }).split("\0").filter(Boolean);
  const changed = [
    ...new Set([
      ...git("diff", "--name-only", "-z", "HEAD"),
      ...git("ls-files", "--others", "--exclude-standard", "-z"),
    ]),
  ];
  const files = git("ls-files", "-z").filter((f) => /\.[jt]sx?$/.test(f));
  const routes = new Set<string>(),
    unknown: string[] = [];
  function route(f: string) {
    const match = f.match(/(?:^|\/)(app|pages)\/(.*)/);
    if (!match) return false;
    const parts = match[2]
      .split("/")
      .filter((v) => !v.startsWith("(") && !v.startsWith("@"));
    if (match[1] === "app") {
      const cut = parts.findIndex((s) =>
        ["components", "ui", "hooks", "lib"].includes(s),
      );
      if (cut >= 0) parts.length = cut;
      else if (/^(page|layout)\./.test(parts.at(-1)!)) parts.pop();
      else return false;
    } else {
      parts[parts.length - 1] = parts.at(-1)!.replace(/\.[jt]sx?$/, "");
      if (parts.at(-1) === "index") parts.pop();
    }
    if (parts[0] === "api" || parts.some((s) => !/^[\w-]+$/.test(s)))
      return false;
    routes.add("/" + parts.join("/"));
    return true;
  }
  for (const f of changed.slice(0, 100)) {
    if (route(f)) continue;
    const symbol = basename(f).replace(/\.[^.]+$/, "");
    let matched = false;
    if (symbol.length > 2 && symbol !== "index")
      for (const page of files
        .filter((f) => /(^|\/)page\.[jt]sx?$/.test(f))
        .slice(0, 300)) {
        if (
          existsSync(page) &&
          lstatSync(page).isFile() &&
          readFileSync(page, "utf8").includes("/" + symbol) &&
          route(page)
        )
          matched = true;
      }
    if (!matched) unknown.push(f);
  }
  return {
    routes: [...routes],
    unmapped: unknown,
    truncated: changed.length > 100,
    confidence: "heuristic",
    checks: [
      "responsive widths",
      "expanded labels",
      "pointer coverage",
      ...(changed.some((f) => /api|query|client/i.test(f))
        ? ["select a GET for retry verification"]
        : []),
    ],
  };
}
function file(dir: string, name: string) {
  const path = join(dir, name);
  if (
    !/^\.frontend-chaos\/scan-[\w-]+$/.test(dir) ||
    [dirname(dir), dir, path].some((f) => lstatSync(f).isSymbolicLink()) ||
    !lstatSync(path).isFile()
  )
    throw Error("Expected local scan evidence");
  return readFileSync(path, "utf8");
}
export async function review(cmd: string, args: string[]) {
  const [arg, second] = args.filter((s) => !s.startsWith("--"));
  if (cmd === "clean") {
    const days = Number(args.find((a) => a.startsWith("--days="))?.slice(7));
    if (
      !Number.isInteger(days) ||
      days < 1 ||
      lstatSync(".frontend-chaos").isSymbolicLink()
    )
      throw Error("Specify --days=N (at least one day)");
    for (const name of readdirSync(".frontend-chaos")) {
      const dir = join(".frontend-chaos", name),
        stat = lstatSync(dir);
      if (
        !/^(?:scan|verify)-[\w-]+$/.test(name) ||
        !stat.isDirectory() ||
        Date.now() - stat.mtimeMs < days * 86400000 ||
        !["report.json", "result.json"].some((f) => existsSync(join(dir, f)))
      )
        continue;
      if (args.includes("--apply")) rmSync(dir, { recursive: true });
      console.log(args.includes("--apply") ? "Removed" : "Would remove", dir);
    }
    return;
  }
  const [root, check, num] = arg.split(":");
  const dir = root.startsWith("scan-") ? ".frontend-chaos/" + root : root;
  if (
    cmd === "report" &&
    !existsSync(join(dir, "report.json")) &&
    existsSync(join(dir, "partial.json"))
  ) {
    const partial = JSON.parse(file(dir, "partial.json"));
    console.log(
      args.includes("--json")
        ? json(partial)
        : "Incomplete scan · " +
            partial.completed +
            "/" +
            partial.total +
            " completed · last started " +
            partial.check +
            "\n" +
            partial.rows
              .map(
                (r: { name: string; status: string; detail: string }) =>
                  r.name + " · " + r.status + " · " + r.detail,
              )
              .join("\n"),
    );
    process.exitCode = 2;
    return;
  }
  const report = JSON.parse(file(dir, "report.json")) as Awaited<
    ReturnType<typeof scan>
  >;
  if (cmd === "export") {
    const output = second ?? "geometry.spec.mjs";
    if (!/\.spec\.(mjs|ts)$/.test(output))
      throw Error("Use a .spec.mjs or .spec.ts output");
    const source = file(
      dir,
      (args.includes("--standalone") ? "standalone" : "geometry") +
        (output.endsWith(".ts") ? ".spec.ts.txt" : ".spec.mjs.txt"),
    );
    save(output, source);
    return console.log("Created " + output);
  }
  if (cmd === "compare") {
    const other = JSON.parse(
      file(
        second.startsWith("scan-") ? ".frontend-chaos/" + second : second,
        "report.json",
      ),
    ) as typeof report;
    if (!report.fingerprint || report.fingerprint !== other.fingerprint)
      throw Error("Incompatible scan plans");
    const { compareRow } = await import("@frontend-chaos/reporter");
    for (const row of other.rows)
      row.comparison = compareRow(
        row,
        report.rows.find((r) => r.name === row.name),
      );
    return console.log(readableScan(other));
  }
  if (cmd === "report" && args.includes("--summary"))
    return console.log(
      json(
        report.summary ?? {
          status: report.status,
          message: "Run a fresh scan for an executive summary.",
        },
      ),
    );
  if (cmd === "report")
    return console.log(
      args.includes("--json") ? json(report) : readableScan(report),
    );
  if (cmd === "investigate") {
    const rows = report.rows.filter((r) => !check || r.name === check);
    if (!rows.length) throw Error("Unknown check");
    return console.log(
      json(
        rows.map((r) => ({
          check: r.name,
          causes: r.causes,
          controls: num
            ? r.geometry?.problems[Number(num) - 1]
            : r.geometry?.problems,
          findings: r.findings,
          network: r.network,
          recovery: r.recovery,
          runtime: r.runtime,
          unmeasured: r.unmeasured,
          controlsStatus: r.controlsStatus,
          windowFiles: r.windowFiles,
          horizontalChecks: r.geometry?.horizontalChecks,
          annotated: r.annotated,
        })),
      ),
    );
  }
  const from = args.find((a) => a.startsWith("--from="))?.slice(7);
  const raw = JSON.parse(
    from ? readFileSync(from, "utf8") : file(dir, "plan.json"),
  );
  const config = readProject() ?? {
    origin:
      args.find((a) => a.startsWith("--origin="))?.slice(9) ??
      "http://localhost:3000",
  };
  const state = args.find((a) => a.startsWith("--storage-state="))?.slice(16);
  if (state) config.storageState = state;
  const browser = await chromium.launch();
  try {
    const result = await scan(browser, config, raw, dir, scanProgress);
    console.log(readableScan(result));
    process.exitCode =
      result.status === "incomplete"
        ? 2
        : result.status === "confirmed" ||
            (cmd === "verify" && result.status !== "pass")
          ? 1
          : 0;
  } finally {
    await browser.close();
  }
}
