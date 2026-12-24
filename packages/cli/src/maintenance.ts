import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve, basename } from "node:path";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";
import { Client as MCPClient } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { readProject, verifyProject } from "@frontend-chaos/reporter";
import { localOrigin } from "@frontend-chaos/network";
import {
  all,
  clients,
  readConfig,
  serverKey,
  type Client,
  cursorRefresh,
  record,
  skillTargets,
} from "./setup-files.js";
import { project, select, addDependency } from "./init.js";
import { inspectSkill, apply, type Edit } from "./sync.js";

import { cursorSetup, cursorMode } from "./cursor.js";
import { stopHookMode, stopHookSetup } from "./stop-setup.js";
const help = `frontend-chaos doctor [--agent=cursor,claude,codex|all] [--offline] [--json]
frontend-chaos update [--agent=cursor,claude,codex|all] [--dry-run] [--latest] [--refresh-mcp] [--cursor-mode=natural|explicit|automatic] [--stop-hook=on|off]
Update synchronizes installed skill resources. Use --latest to also upgrade the npm or pnpm development dependency.`;
const local = "node_modules/frontend-chaos";
const cli = join(local, "src/cli.js");
type Check = {
  status: "ok" | "warn" | "error" | "change";
  label: string;
  detail: string;
};
function version(root: string): string {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  if (pkg.name !== "frontend-chaos" || typeof pkg.version !== "string")
    throw Error("Invalid Frontend Chaos package");
  return pkg.version;
}
function latest() {
  const found = execFileSync(
    "npm",
    [
      "view",
      "frontend-chaos@latest",
      "version",
      "--prefer-online",
      "--fetch-retries=0",
      "--registry=https://registry.npmjs.org",
    ],
    {
      timeout: 12000,
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf8",
      shell: process.platform === "win32",
    },
  ).trim();
  if (!/^\d+\.\d+\.\d+$/.test(found)) throw Error("Unexpected npm version");
  return found;
}
function newer(candidate: string, current: string) {
  const a = candidate.split(".").map(Number),
    b = current.split("-")[0].split(".").map(Number);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return current.includes("-rc.");
}
async function probe(entry: unknown, installed: string) {
  if (!record(entry) || entry.disabled === true || entry.enabled === false)
    throw Error("Invalid or disabled MCP server");
  const args = entry.args;
  if (
    entry.command !== "node" ||
    !Array.isArray(args) ||
    args.length !== 2 ||
    args[1] !== "mcp" ||
    typeof args[0] !== "string" ||
    (entry.cwd !== undefined && entry.cwd !== ".") ||
    !existsSync(args[0]) ||
    realpathSync(args[0]) !== realpathSync(cli)
  )
    throw Error(
      "Expected node ./node_modules/frontend-chaos/src/cli.js mcp. Custom commands are never executed.",
    );
  if (entry.env !== undefined && !record(entry.env))
    throw Error("Invalid MCP environment");
  const project = readProject();
  const origin = project
    ? (await verifyProject(project)).origin
    : localOrigin(String(entry.env?.CHAOS_ORIGIN ?? "http://127.0.0.1:4173"));
  const client = new MCPClient({
    name: "frontend-chaos-doctor",
    version: installed,
  });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [resolve(cli), "mcp"],
    env: { CHAOS_ORIGIN: origin },
    stderr: "ignore",
  });
  const timeout = { timeout: 5000 };
  try {
    await client.connect(transport, timeout);
    const server = client.getServerVersion();
    if (server?.name !== "frontend-chaos" || server.version !== installed)
      throw Error("MCP version mismatch. Reinstall the package.");
    const { tools } = await client.listTools({}, timeout);
    const required = [
      "chaos_login",
      "chaos_explore",
      "chaos_verify_exploration",
      "chaos_investigate",
      "chaos_reachability",
      "chaos_keyboard",
      "chaos_fixture",
      "chaos_hit_test",
      "chaos_breakpoints",
      "chaos_network_timeline",
      "chaos_evidence",
      "chaos_reproduce",
      "chaos_verify_fix",
      "chaos_verify_change",
      "chaos_checklist",
      "chaos_catalog",
      "chaos_plan",
      "chaos_scan",
      "chaos_run",
      "chaos_replay",
      "chaos_compare",
      "chaos_export_test",
    ];
    const missing = required.filter(
      (name) => !tools.some((t) => t.name === name),
    );
    if (missing.length) throw Error("Missing tools: " + missing.join(", "));
    const result = await client.callTool(
      { name: "chaos_catalog", arguments: {} },
      undefined,
      timeout,
    );
    const first = Array.isArray(result.content) ? result.content[0] : undefined;
    if (
      result.isError ||
      first?.type !== "text" ||
      JSON.parse(first.text).origin !== origin
    )
      throw Error("Catalog origin mismatch");
    return (
      installed +
      " · " +
      tools.length +
      " tools · " +
      origin +
      " · fresh stdio connection"
    );
  } finally {
    await client.close();
  }
}
const missingServer = (client: Client) =>
  "No project MCP server, so the agent may have no chaos tools. To add it, run npx frontend-chaos init --agent=" +
  client +
  ". Skill-only use is supported.";
function hasServer(client: Client) {
  try {
    return serverKey(client, readConfig(client).servers) !== undefined;
  } catch {
    // Doctor reports an invalid file. Do not suggest init, which would refuse it.
    return true;
  }
}
function upgrade(installed: string, args: string[]) {
  const app = project();
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  if (
    !pkg.devDependencies?.["frontend-chaos"] ||
    pkg.dependencies?.["frontend-chaos"] ||
    !["npm", "pnpm"].includes(app.manager)
  )
    throw Error(
      "Upgrade frontend-chaos with your package manager, then run update without --latest.",
    );
  let target: string;
  try {
    target = latest();
  } catch {
    throw Error(
      "Cannot reach npm. Run update without --latest for local skills.",
    );
  }
  if (!newer(target, installed)) return false;
  console.log(
    "Upgrade " + installed + " to " + target + " with " + app.manager,
  );
  if (args.includes("--dry-run")) {
    console.log(
      "After install, sync recognized skill files from the new package.",
    );
    return true;
  }
  addDependency(app.manager, target);
  if (version(local) !== target)
    throw Error("Check your workspace dependency installation.");
  execFileSync(
    process.execPath,
    [resolve(cli), "update", ...args.filter((a) => a !== "--latest")],
    { stdio: "inherit" },
  );
  return true;
}
export async function maintain(
  root: string,
  command: "doctor" | "update",
  args: string[],
) {
  const doctor = command === "doctor";
  if (args.includes("--help") || args.includes("-h")) return console.log(help);
  const options = doctor
    ? ["--json", "--offline"]
    : ["--dry-run", "--latest", "--refresh-mcp"];
  if (
    args.some(
      (a) =>
        !options.includes(a) &&
        !a.startsWith("--agent=") &&
        (doctor || !/^--(cursor-mode|stop-hook)=/.test(a)),
    )
  )
    throw Error(help);
  const agent =
    args.find((a) => a.startsWith("--agent="))?.slice(8) ??
    (args.some((a) => a.startsWith("--cursor-mode=")) ? "cursor" : undefined);
  const selected = agent === undefined ? all : select(agent);
  const mode = cursorMode(args, selected);
  const stopMode = stopHookMode(args, selected);
  if (args.includes("--refresh-mcp") && !selected.includes("cursor"))
    throw Error("--refresh-mcp requires Cursor");
  const checks: Check[] = [];
  const add = (status: Check["status"], label: string, detail: string) =>
    checks.push({ status, label, detail });
  const edits: Edit[] = [];
  const installed = existsSync(cli) ? version(local) : undefined;
  const running = version(root);
  const dry = args.includes("--dry-run");
  const finish = () => {
    const failures = checks.some((c) => c.status === "error");
    if (args.includes("--json"))
      console.log(JSON.stringify({ installed, running, checks }, null, 2));
    else
      for (const c of checks)
        console.log("[" + c.status + "] " + c.label + " · " + c.detail);
    if (failures) process.exitCode = 1;
  };
  if (!installed) {
    add(
      "error",
      "Package",
      "No project-local frontend-chaos. Run init in the app directory.",
    );
    return finish();
  }
  if (args.includes("--latest") && upgrade(installed, args)) return;
  const matched = installed === running;
  add(
    matched ? "ok" : "error",
    "Package",
    matched
      ? installed
      : "Installed " +
          installed +
          ", running " +
          running +
          ". Run npx frontend-chaos@latest update --latest",
  );
  if (!matched && !doctor) return finish();
  if (doctor) {
    if (!args.includes("--offline")) {
      try {
        const v = latest();
        add(
          newer(v, installed) ? "warn" : "ok",
          "npm latest",
          v + (newer(v, installed) ? " · run update --latest" : ""),
        );
      } catch {
        add("warn", "npm latest", "Unavailable. Local checks continue.");
      }
    }
    try {
      const project = readProject();
      if (project) {
        const { origin, address } = await verifyProject(project);
        if (!args.includes("--offline")) {
          const { createConnection } = await import("node:net");
          const u = new URL(origin);
          const listening = await new Promise<boolean>((resolve) => {
            const sock = createConnection({
              host: address,
              port: Number(u.port || (u.protocol === "https:" ? 443 : 80)),
            });
            const finish = (ok: boolean) => {
              sock.destroy();
              resolve(ok);
            };
            sock
              .once("connect", () => finish(true))
              .once("error", () => finish(false))
              .setTimeout(1500, () => finish(false));
          });
          add(
            listening ? "ok" : "warn",
            "Server",
            listening
              ? "Local port accepts connections"
              : "Start the local development server and check the configured port.",
          );
        }
        const storageState = ".frontend-chaos/session/state.json";
        if (existsSync(storageState)) {
          const active = await verifyProject({ ...project, storageState }).then(
            () => true,
            () => false,
          );
          add(
            active ? "ok" : "warn",
            "Session",
            active
              ? "Local state matches the origin. Verify on a protected route."
              : "Check session expiry or run login --replace.",
          );
        }
        add(
          "ok",
          "Project",
          origin +
            " → " +
            address +
            (project.caFile ? " · local CA" : "") +
            (project.storageState ? " · scoped storage state" : ""),
        );
      }
    } catch (err) {
      add(
        "error",
        "Project",
        err instanceof Error ? err.message : "Invalid project configuration",
      );
      return finish();
    }
    const browser = chromium.executablePath();
    if (existsSync(browser)) add("ok", "Chromium", "Browser executable found");
    else
      add(
        "warn",
        "Chromium",
        "Executable missing. Run npx playwright install chromium",
      );
  }
  let targets = 0;
  for (const client of selected) {
    const name = clients[client].name;
    try {
      const paths = skillTargets(client);
      const detected = paths.some((p) => existsSync(p));
      let entry: unknown;
      if (doctor) {
        try {
          const { servers } = readConfig(client);
          const key = serverKey(client, servers);
          entry = key ? servers?.[key] : undefined;
          if (key && client === "cursor") {
            // Cursor has no live stdio handle here. Check only the known project tool descriptors.
            const cwd = process.cwd();
            const directory = join(
              homedir(),
              ".cursor",
              "projects",
              cwd.replace(/^[\\/]+/, "").replace(/[\\/]/g, "-"),
              "mcps",
              "project-0-" + basename(cwd) + "-" + key,
              "tools",
            );
            const indexed = existsSync(directory);
            const missing = ["chaos_plan", "chaos_scan"].filter(
              (name) => !existsSync(join(directory, name + ".json")),
            );
            const advice =
              "Run update --agent=cursor --refresh-mcp if tools are missing.";
            if (!indexed)
              add(
                "warn",
                "Cursor tools",
                key +
                  " · No local index found. Verify chaos_plan and chaos_scan inside Cursor. " +
                  advice,
              );
            else if (missing.length)
              add(
                "warn",
                "Cursor tools",
                key +
                  " · Tool index missing " +
                  missing.join(", ") +
                  ". " +
                  advice,
              );
            else
              add(
                "ok",
                "Cursor tools",
                key +
                  " · chaos_plan and chaos_scan indexed. Confirm live availability in the editor.",
              );
          }
        } catch {
          add(
            "error",
            name + " MCP",
            "Invalid or unsafe configuration at " + clients[client].config,
          );
          if (agent === undefined && !detected) continue;
        }
      }
      if (
        !doctor &&
        client === "cursor" &&
        (detected || args.includes("--refresh-mcp") || agent !== undefined)
      ) {
        try {
          const edit = cursorRefresh(installed, args.includes("--refresh-mcp"));
          if (edit) edits.push(edit);
          else if (
            args.includes("--refresh-mcp") &&
            !serverKey(client, readConfig(client).servers)
          )
            add(
              "warn",
              "Cursor MCP",
              "No project server. Run init --agent=cursor.",
            );
        } catch (err) {
          add(
            args.includes("--refresh-mcp") ? "error" : "warn",
            "Cursor MCP",
            err instanceof Error ? err.message : "Review configuration",
          );
        }
      }
      if (agent === undefined && !detected && entry === undefined) continue;
      if (client === "cursor") {
        const setup = cursorSetup(mode);
        edits.push(...setup.edits);
        if (setup.custom)
          add(
            "warn",
            "Cursor rule",
            "Customized. Preserved for manual review.",
          );
        else if (doctor && setup.edits.length)
          add(
            "warn",
            "Cursor mode",
            "Run update --agent=cursor to sync " + setup.mode + " mode.",
          );
        else add("ok", "Cursor mode", setup.mode);
      }
      if (stopMode && (detected || agent !== undefined))
        edits.push(...stopHookSetup(client, stopMode));
      targets++;
      for (const path of paths) {
        const scan = inspectSkill(root, path);
        if (!scan.installed && !detected && agent === undefined) {
          add(
            "warn",
            name,
            "No skill directory. Use init " + client + " if desired.",
          );
          continue;
        }
        for (const file of scan.custom)
          add("warn", file, "Customized. Preserved for manual review.");
        if (scan.edits.length) {
          edits.push(...scan.edits);
          if (doctor)
            add(
              "error",
              path,
              (scan.installed ? "Outdated or incomplete" : "Missing") +
                " · run npx frontend-chaos update --agent=" +
                client,
            );
        } else if (!scan.custom.length) add("ok", path, "Current");
      }
      if (doctor) {
        if (entry === undefined)
          add("warn", name + " MCP", missingServer(client));
        else add("ok", name + " MCP", await probe(entry, installed));
      } else if (!args.includes("--refresh-mcp") && !hasServer(client))
        add("warn", name + " MCP", missingServer(client));
    } catch (e) {
      add("error", name, e instanceof Error ? e.message : "Check setup");
    }
  }
  if (!targets && !checks.some((c) => c.status === "error"))
    add(
      "warn",
      "Skills",
      "No installed skills. Use init or specify --agent=cursor,claude,codex.",
    );
  if (!doctor && !checks.some((c) => c.status === "error")) {
    if (!dry) {
      apply(edits);
      for (const edit of edits)
        if (
          !existsSync(edit.file) ||
          readFileSync(edit.file, "utf8") !== edit.after
        )
          throw Error("Setup verification failed: " + edit.file);
    }
    for (const e of edits)
      add(
        "change",
        e.file,
        e.file === clients.cursor.config
          ? dry
            ? "Would rotate Cursor MCP identifier"
            : "Rotated Cursor MCP identifier. Approve the new entry and verify chaos_plan and chaos_scan."
          : dry
            ? "Would sync"
            : "Updated",
      );
    if (edits.length && !dry)
      add(
        "ok",
        "Next step",
        "Restart your editor to reload the updated skills.",
      );
  }
  finish();
}
