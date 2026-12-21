import {
  suggest,
  scanShape,
  planScan,
  proposeScan,
} from "@frontend-chaos/core";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { type Browser, type Page, chromium } from "playwright";
import { z } from "zod/v4";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  startSession,
  localOrigin,
  parseScenario,
} from "@frontend-chaos/playwright";
import {
  sessionSchema,
  type Plan,
  type Action,
  type Reply,
  action,
  assertion,
  response,
} from "@frontend-chaos/core";
import {
  description,
  scan,
  readProject,
  verifyProject,
  compare,
  digest,
  execute,
  newDir,
  pageFor,
  evidence,
  catalog,
  json,
  save,
  spec,
} from "@frontend-chaos/reporter";

export async function start() {
  const server = new McpServer(
    { name: "frontend-chaos", version: "0.7.0" },
    {
      instructions:
        "Review related findings and screenshots before repair. Preserve roles, single-line input behavior, keyboard access and original assertions. Report suspected false positives. Request screenshot on both runs to compare visually.",
    },
  );
  const project = readProject();
  const origin = project
    ? (await verifyProject(project)).origin
    : localOrigin(process.env.CHAOS_ORIGIN ?? "http://127.0.0.1:4173");
  const examples = catalog(
    fileURLToPath(
      new URL("../../../../skills/frontend-chaos/scenarios", import.meta.url),
    ),
  );
  const object = z.record(z.string(), z.unknown());
  const id = z.string().min(1);
  let browser: Browser | undefined;
  let live: {
    page: Page;
    session: Awaited<ReturnType<typeof startSession>>;
    input: Plan;
  } | null = null;
  let busy = false;
  const history = new Map<string, ReturnType<typeof parseScenario>>();
  async function ensure() {
    return (browser ??= await chromium.launch());
  }
  async function stop() {
    const old = live;
    live = null;
    if (old)
      try {
        await old.session.close();
      } finally {
        await old.page.close();
      }
  }
  function current() {
    if (!live) throw Error("Start a session first");
    return live;
  }
  function remember(run: string, scenario: ReturnType<typeof parseScenario>) {
    if (history.size >= 100) history.delete(history.keys().next().value!);
    history.set(run, scenario);
  }
  async function run(input: unknown, screenshot = false) {
    const plan = parseScenario(input);
    const report = await execute(await ensure(), origin, plan, {
      screenshot,
      project,
    });
    remember(report.dir, plan);
    return report;
  }
  function tool<T extends z.ZodRawShape>(
    name: string,
    description: string,
    inputSchema: T,
    fn: (args: z.output<z.ZodObject<T>>) => unknown,
  ) {
    server.registerTool(
      "chaos_" + name,
      { description, inputSchema: z.object(inputSchema) },
      async (args: unknown) => {
        if (busy)
          return {
            isError: true,
            content: [
              { type: "text", text: "Finish the current operation first" },
            ],
          };
        busy = true;
        try {
          return {
            content: [
              {
                type: "text",
                text: json(await fn(z.object(inputSchema).parse(args))),
              },
            ],
          };
        } catch (err) {
          return {
            isError: true,
            content: [{ type: "text", text: String(err) }],
          };
        } finally {
          busy = false;
        }
      },
    );
  }
  tool(
    "plan",
    "Build a validated scan plan from the route, visible ready marker and optional operation chosen by the coding agent. No browser or file access.",
    { ...scanShape, source: z.string().max(50000).optional() },
    (args) => proposeScan(args),
  );
  tool(
    "scan",
    "Run a local scan and return grouped evidence. Use the input object from chaos_plan. Only request auth or screenshots when the user authorizes them.",
    scanShape,
    async (args) => {
      const { input } = planScan(args);
      return scan(await ensure(), project ?? { origin }, input);
    },
  );
  tool(
    "suggest",
    "Suggest scenarios from a supplied sanitized code excerpt. Never reads files.",
    { source: z.string().max(100000) },
    ({ source }) => ({ checks: suggest(source) }),
  );
  tool(
    "catalog",
    "Show configured origin, scenario schema and bundled example names. No browser needed.",
    {},
    () => ({
      origin,
      examples: examples.map((e) => e.plan.name),
      schema: description(),
    }),
  );
  tool(
    "example",
    "Read a bundled example as JSON.",
    { name: id },
    ({ name }) => {
      const entry = examples.find((e) => e.plan.name === name);
      if (!entry) throw Error("Unknown example");
      return entry.plan;
    },
  );
  tool(
    "run",
    "Execute a complete scenario on the configured test origin. Writes local run evidence.",
    { scenario: object, screenshot: z.boolean().optional() },
    ({ scenario, screenshot }) => run(scenario, screenshot),
  );
  tool(
    "replay",
    "Replay a run by its dir from this server process.",
    { dir: id, screenshot: z.boolean().optional() },
    ({ dir, screenshot }) => {
      if (!history.has(dir))
        throw Error(
          "Unknown run. Use the CLI for saved runs from previous sessions.",
        );
      return run(history.get(dir), screenshot);
    },
  );
  tool(
    "compare",
    "Create a local side-by-side report for two runs of the same scenario. Request screenshot on both runs.",
    { before: id, after: id },
    ({ before, after }) => {
      if (!history.has(before) || !history.has(after))
        throw Error("Unknown run in this session");
      return compare(before, after);
    },
  );
  tool(
    "export_test",
    "Return Playwright source as text. Does not write code.",
    { scenario: object, standalone: z.boolean().optional() },
    ({ scenario, standalone }) => ({ source: spec(scenario, standalone) }),
  );
  tool(
    "start_session",
    "Navigate and intercept declared requests. Supply a plan with name, path and requests. Send steps separately.",
    { plan: object },
    async ({ plan }) => {
      if (live) throw Error("Close the current session first");
      const page = await pageFor(await ensure(), origin, project);
      try {
        const { expect: _expect, ...rest } = plan;
        const input = sessionSchema.parse({ ...rest, steps: [] });
        const session = await startSession(page, origin, input);
        live = { page, session, input };
        return session.summary();
      } catch (e) {
        await page.close();
        throw e;
      }
    },
  );
  async function step(s: Action, override?: Reply) {
    const { session, input } = current();
    await session.step(s, override);
    if (override && "id" in s)
      input.requests.find((r) => r.id === s.id)!.response = override;
    input.steps.push(s);
    return session.summary();
  }
  tool(
    "step",
    "Perform a fill, click, press, wait, viewport, stress or cancelled step.",
    { step: object },
    ({ step: s }) => step(action.parse(s)),
  );
  tool(
    "inspect_requests",
    "Show declared request states and selected jitter and failures.",
    {},
    () => current().session.summary(),
  );
  tool(
    "hold_response",
    "Wait for a declared request to be intercepted.",
    { id },
    ({ id }) => step({ op: "hold", id }),
  );
  tool(
    "release_response",
    "Release a held request with the configured response.",
    { id },
    ({ id }) => step({ op: "release", id }),
  );
  tool(
    "inject_failure",
    "Release a held request with HTTP 500 or a simulated network error.",
    {
      id,
      error: z.enum(["http500", "failed", "timedout", "internetdisconnected"]),
    },
    ({ id, error }) =>
      step(
        { op: "release", id },
        response.parse(
          error === "http500"
            ? { kind: "json", status: 500, body: {} }
            : { kind: "abort", error },
        ),
      ),
  );
  tool(
    "capture_evidence",
    "Save a local screenshot. With expect, also finish the scenario and save replayable evidence.",
    { expect: object.optional() },
    async ({ expect }) => {
      const { session, page, input } = current();
      if (!expect) {
        const dir = newDir("capture");
        await evidence(page, dir, input.mask ?? []);
        return { dir, requests: session.summary() };
      }
      const plan = parseScenario({ ...input, expect: assertion.parse(expect) });
      const report = await session.check(plan.expect);
      const dir = newDir(plan.name);
      await evidence(page, dir, plan.mask);
      save(join(dir, "scenario.json"), json(plan));
      const result = {
        ...report,
        origin,
        dir,
        fingerprint: digest(plan),
        screenshot: true,
      };
      save(join(dir, "report.json"), json(result));
      remember(dir, plan);
      await stop();
      return result;
    },
  );
  tool(
    "close_session",
    "Discard interactive state and close the browser page.",
    {},
    async () => {
      await stop();
      return { closed: true };
    },
  );
  const transport = new StdioServerTransport();
  await server.connect(transport);
  const close = transport.onclose;
  transport.onclose = () => {
    close?.();
    browser?.close().catch(() => {});
  };
}
