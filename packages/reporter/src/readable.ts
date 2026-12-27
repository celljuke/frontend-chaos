import type { parseScenario } from "@frontend-chaos/core";
type Scenario = ReturnType<typeof parseScenario>;
const literal = (value: unknown) => JSON.stringify(value);

// Emit only operations whose behavior can be expressed directly in Playwright.
// Complex schedules use the full bundled engine instead.
export function readable(plan: Scenario) {
  if (
    !("text" in plan.expect) ||
    plan.strict ||
    plan.writes === "echo" ||
    plan.dialogs === "accept" ||
    plan.steps.some((s) => s.op === "wait" && s.text === undefined) ||
    plan.sockets.length ||
    plan.streams.length ||
    plan.requests.some(
      (r) =>
        r.trpc ||
        r.graphql ||
        r.response.kind === "pass" ||
        r.delayMs ||
        r.jitterMs ||
        r.failureRate,
    )
  )
    return;
  const rules = plan.requests.map(
    (r) => "    " + literal({ id: r.id, key: r.method + " " + r.url }) + ",",
  );
  const steps: string[] = [];
  for (const step of plan.steps) {
    const loc =
      "selector" in step && step.selector
        ? "page.locator(" + literal(step.selector) + ")"
        : "";
    switch (step.op) {
      case "click":
        steps.push(
          "await " +
            loc +
            ".click(" +
            (step.modifiers
              ? "{ modifiers: " + literal(step.modifiers) + " }"
              : "") +
            ");",
        );
        break;
      case "doubleClick":
        steps.push("await " + loc + ".dblclick();");
        break;
      case "hover":
        steps.push("await " + loc + ".hover();");
        break;
      case "select":
        steps.push(
          "await " + loc + ".focus();",
          "await " + loc + ".selectOption(" + literal(step.value) + ");",
        );
        break;
      case "press":
        steps.push(
          "await " +
            (loc || "page.keyboard") +
            ".press(" +
            literal(step.key) +
            ");",
        );
        break;
      case "type":
        steps.push("await page.keyboard.type(" + literal(step.text) + ");");
        break;
      case "fill":
        steps.push("await " + loc + ".fill(" + literal(step.value) + ");");
        break;
      case "viewport":
        steps.push(
          "await page.setViewportSize({ width: " +
            step.width +
            ", height: " +
            step.height +
            " });",
        );
        break;
      case "wait":
        steps.push(
          "await expect(" + loc + ").toBeVisible({ timeout });",
          "await expect.poll(async () => (await " +
            loc +
            ".innerText()).trim(), { timeout }).toBe(" +
            literal(step.text) +
            ");",
        );
        break;
      case "hold":
        steps.push(
          "await expect.poll(() => pending.has(" +
            literal(step.id) +
            "), { timeout }).toBe(true);",
        );
        break;
      case "release": {
        const reply = plan.requests.find((r) => r.id === step.id)!.response;
        const route = "await pending.get(" + literal(step.id) + ")";
        if (reply.kind === "abort")
          steps.push(route + ".abort(" + literal(reply.error) + ");");
        else if (reply.kind === "json") {
          const body = [204, 205, 304].includes(reply.status)
            ? ""
            : ", json: " +
              (literal(reply.body).includes('"__proto__":')
                ? "JSON.parse(" + literal(literal(reply.body)) + ")"
                : literal(reply.body));
          steps.push(
            route + ".fulfill({ status: " + reply.status + body + " });",
          );
        } else return;
        break;
      }
      default:
        return;
    }
  }
  return [
    'import { test, expect } from "@playwright/test";',
    "",
    'test.use({ serviceWorkers: "block" });',
    "test(" + literal(plan.name) + ", async ({ page, baseURL }) => {",
    '  const origin = process.env.CHAOS_ORIGIN || process.env.BASE_URL || baseURL || "http://127.0.0.1:4173";',
    "  const base = new URL(origin);",
    '  if (!["http:", "https:"].includes(base.protocol) || !["localhost", "127.0.0.1", "[::1]"].includes(base.hostname) ||',
    '      ![base.origin, base.origin + "/"].includes(origin)) throw Error("Expected a loopback origin");',
    "  const timeout = " + plan.timeoutMs + ";",
    "  page.setDefaultTimeout(timeout);",
    "",
    "  const rules = [",
    ...rules,
    "  ];",
    "  const pending = new Map();",
    "  const repeats = [];",
    '  await page.route("**/*", route => {',
    "    const request = route.request();",
    "    const url = new URL(request.url());",
    "    if (url.origin !== base.origin) return route.abort();",
    '    const key = request.method() + " " + request.url().slice(base.origin.length);',
    "    const matches = rules.filter(rule => rule.key === key);",
    "    const next = matches.find(rule => !pending.has(rule.id));",
    "    if (next) { pending.set(next.id, route); return; }",
    "    if (matches.length) { repeats.push(key); return route.abort(); }",
    '    return ["GET", "HEAD"].includes(request.method()) ? route.fallback() : route.abort();',
    "  });",
    "",
    "  await page.goto(base.origin + " +
      literal(plan.path) +
      ', { waitUntil: "domcontentloaded" });',
    ...steps.map((s) => "  " + s),
    "",
    "  const result = page.locator(" + literal(plan.expect.selector) + ");",
    "  await expect(result).toBeVisible({ timeout });",
    "  expect((await result.innerText()).trim()).toBe(" +
      literal(plan.expect.text) +
      ");",
    '  expect(repeats, "Unexpected repeated requests").toEqual([]);',
    "});",
    "",
  ].join("\n");
}
