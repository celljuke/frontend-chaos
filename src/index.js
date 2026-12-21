import { z } from "zod";

const str = z.string().min(1);
const id = str.regex(/^[a-zA-Z0-9_-]+$/);
const selector = { selector: str };
const path = str.regex(/^\/(?!\/)/).refine((p) => !/[\\#\s]/.test(p));
const response = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("json"),
    status: z.number().int().min(200).max(599).default(200),
    body: z.json(),
  }),
  z.strictObject({
    kind: z.literal("abort"),
    error: z.enum(["failed", "timedout", "internetdisconnected"]),
  }),
]);
const schema = z.strictObject({
  name: id,
  path,
  timeoutMs: z.number().int().min(100).max(30000).default(4000),
  requests: z.array(z.strictObject({ id, url: path, response })).min(1),
  steps: z
    .array(
      z.discriminatedUnion("op", [
        z.strictObject({
          op: z.literal("fill"),
          ...selector,
          value: z.string(),
        }),
        z.strictObject({ op: z.literal("click"), ...selector }),
        z.strictObject({ op: z.literal("hold"), id }),
        z.strictObject({ op: z.literal("release"), id }),
        z.strictObject({
          op: z.literal("wait"),
          ...selector,
          text: z.string(),
        }),
      ]),
    )
    .min(1),
  expect: z.strictObject({ ...selector, text: z.string() }),
});
export function parseScenario(input) {
  const plan = schema.parse(input);
  const ids = new Map(plan.requests.map((r) => [r.id, "new"]));
  if (
    ids.size !== plan.requests.length ||
    new Set(plan.requests.map((r) => r.url)).size !== ids.size
  )
    throw Error("Use distinct IDs and request URLs");
  for (const step of plan.steps) {
    if (!("id" in step)) continue;
    const hold = step.op === "hold";
    if (ids.get(step.id) !== (hold ? "new" : "held"))
      throw Error("Invalid hold/release order: " + step.id);
    ids.set(step.id, hold ? "held" : "released");
  }
  if ([...ids.values()].some((state) => state !== "released"))
    throw Error("Hold and release every request once");
  return plan;
}

export function localOrigin(value) {
  const u = new URL(value);
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(u.hostname) ||
    !["http:", "https:"].includes(u.protocol) ||
    value.replace(/\/$/, "") !== u.origin
  )
    throw Error("Use a loopback origin like http://localhost:3000");
  return u.origin;
}

async function deadline(promise, ms, message) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error(message)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// Use a fresh page with serviceWorkers: 'block'. Matching GETs never reach the backend.
export async function runScenario(page, origin, input) {
  const base = localOrigin(origin);
  const plan = parseScenario(input);
  const timeout = plan.timeoutMs;
  const events = [];
  const pending = new Map();
  let duplicate;
  for (const req of plan.requests) {
    let notify;
    const arrived = new Promise((resolve) => {
      notify = resolve;
    });
    pending.set(base + req.url, { ...req, arrived, notify });
  }
  const byId = new Map([...pending.values()].map((r) => [r.id, r]));
  const intercept = async (route) => {
    const request = route.request();
    const req = pending.get(request.url());
    if (!req || request.method() !== "GET") return route.fallback();
    if (req.route) {
      duplicate = req.id;
      return route.abort();
    }
    req.route = route;
    req.notify();
  };
  await page.route("**/*", intercept);
  let stage = "navigate";
  try {
    await page.goto(base + plan.path, {
      waitUntil: "domcontentloaded",
      timeout,
    });
    for (const step of plan.steps) {
      stage = step.op + " " + (step.id ?? step.selector);
      const req = byId.get(step.id);
      switch (step.op) {
        case "fill":
          await page.locator(step.selector).fill(step.value, { timeout });
          break;
        case "click":
          await page.locator(step.selector).click({ timeout });
          break;
        case "hold":
          await deadline(
            req.arrived,
            timeout,
            "Expected request never arrived: " + req.id,
          );
          break;
        case "release": {
          const r = req.response;
          if (r.kind === "abort") await req.route.abort(r.error);
          else await req.route.fulfill({ status: r.status, json: r.body });
          req.done = true;
          break;
        }
        case "wait": {
          const target = page.locator(step.selector);
          const end = Date.now() + timeout;
          while (true) {
            const remaining = end - Date.now();
            if (remaining <= 0)
              throw Error("Timed out waiting for " + step.selector);
            if (
              (await target.isVisible()) &&
              (await target.innerText({ timeout: remaining })).trim() ===
                step.text
            )
              break;
            await new Promise((resolve) => setTimeout(resolve, 20));
          }
          break;
        }
      }
      events.push(stage);
    }
    stage = "assert " + plan.expect.selector;
    const result = page.locator(plan.expect.selector);
    await result.waitFor({ state: "visible", timeout });
    const actual = (await result.innerText({ timeout })).trim();
    if (duplicate) throw Error("Repeated request: " + duplicate);
    return {
      name: plan.name,
      status: actual === plan.expect.text ? "pass" : "fail",
      expected: plan.expect.text,
      actual,
      events,
    };
  } catch (e) {
    return {
      name: plan.name,
      status: "error",
      stage,
      error: e.message,
      events,
    };
  } finally {
    await page.unroute("**/*", intercept);
    await Promise.allSettled(
      [...pending.values()]
        .filter((r) => r.route && !r.done)
        .map((r) => r.route.abort()),
    );
  }
}
