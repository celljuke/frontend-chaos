import type {
  Dialog,
  Page,
  Request as PlaywrightRequest,
  Route,
} from "playwright";
import type {
  Action,
  Assertion,
  Reply,
  Rule,
  Plan,
} from "@frontend-chaos/core";
import {
  measureControls,
  stress,
  inspect,
  summarize,
  type Issue,
} from "@frontend-chaos/ui";
import {
  localOrigin,
  managedOrigins,
  trpcRead,
  peerReads,
  decisions,
  installStreams,
  observe,
  observations,
  allowedOrigins,
  graphqlName,
  isRead,
  readRules,
  remember as rememberSaves,
  sendSaves,
} from "@frontend-chaos/network";
import {
  focusedName,
  hiddenText,
  hideSecrets,
  scrolled,
  scrollLeft,
  settle,
  type Seen,
} from "./view.js";
import {
  beforeSave,
  canFail,
  judgeFailedSave,
  type BeforeSave,
  type SaveProblem,
} from "./failed-save.js";
type Change = { event: string; ms: number; id?: string };
type Pending = Rule & {
  route?: Route;
  rpc?: ReturnType<typeof trpcRead>;
  isolation?: {
    procedure: string;
    batch: boolean;
    index: number;
    count: number;
    forwarded: number;
    transportStatus: number;
    procedureStatus: number;
    retryInputMatched?: boolean;
  };
  held?: boolean;
  done?: boolean;
  releasing?: boolean;
  cancelled?: boolean;
  delay: number;
  fail: boolean;
  arrived: ReturnType<typeof signal>;
  cancel: ReturnType<typeof signal>;
};
async function deadline(promise: Promise<void>, ms: number, message: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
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
function signal() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
const saveProblems: Record<SaveProblem, string> = {
  "false-success": "The page showed a success message",
  "no-error": "The page showed no error message",
  "still-loading": "The page kept loading and never showed an error",
  "lost-text": "The text the user entered was gone",
  "dead-retry": "The retry button did not send the request again",
};
export async function openSession(
  page: Page,
  origin: string,
  plan: Plan & { expect?: Assertion },
) {
  const managed = managedOrigins.get(page);
  if (managed && managed !== origin.replace(/\/$/, ""))
    throw Error("Project origin mismatch");
  const base = managed ?? localOrigin(origin),
    timeout = plan.timeoutMs,
    started = Date.now();
  const events: string[] = [],
    timeline: Change[] = [],
    counts = new Map<string, number>(),
    issues: Issue[] = [];
  let measuredControls: string[] | undefined;
  const watch = observations.get(page) ?? observe(page, base);
  // Declared error replies are part of the plan. Do not list them as findings.
  const observed = () => {
    const { failedResponses: _planned, ...rest } = watch.summary();
    return rest;
  };
  const choices = decisions(plan.seed, plan.requests);
  const rules: Pending[] = plan.requests.map((r, i) => ({
    ...r,
    ...choices[i],
    arrived: signal(),
    cancel: signal(),
  }));
  const key = (method: string, url: string) => method + " " + url;
  const record = (event: string, id?: string) =>
    timeline.push({ event, id, ms: Date.now() - started });
  let unexpected: string | undefined;
  const failedSave =
    plan.expect && "failedSave" in plan.expect ? plan.expect : undefined;
  // A manual session names its assertion last, so prepare for every write.
  const saves = rules.filter((r) =>
    failedSave ? r.id === failedSave.failedSave : !plan.expect && canFail(r),
  );
  const before = new Map<string, BeforeSave>(),
    early = new Map<string, boolean>(),
    lastSent = new Map<string, number>(),
    dialogs: string[] = [];
  const recent: Seen = { writes: [], dialogs: [] };
  let errorsShown = 0;
  const memory = plan.writes === "echo" ? rememberSaves(page, base) : undefined;
  const send = plan.writes === "real" ? sendSaves.get(page) : undefined;
  if (plan.writes === "real" && !send)
    throw Error(
      'writes "real" needs realSaves in frontend-chaos.config.ts. Ask the user which local test server may receive saves.',
    );
  const accept = plan.dialogs === "accept";
  const dialog = (d: Dialog) => {
    if (d.type() === "alert") dialogs.push(d.message());
    if (recent.dialogs.length < 20)
      recent.dialogs.push({
        type: d.type(),
        message: d.message(),
        answer: accept ? "accepted" : "dismissed",
      });
    void (accept ? d.accept(d.defaultValue()) : d.dismiss()).catch(() => {});
  };
  if (saves.length || accept) page.on("dialog", dialog);
  const remember = async () => {
    const waiting = saves.filter((r) => !r.route);
    if (!waiting.length) return;
    const view = await beforeSave(page, plan);
    for (const name of ["success", "error"] as const) {
      const selector = failedSave?.[name];
      if (
        selector &&
        (await page.locator(selector).filter({ visible: true }).count())
      )
        throw Error(
          "The " +
            name +
            " message is already visible before the save: " +
            selector,
        );
    }
    for (const r of waiting) if (!r.route) before.set(r.id, view);
  };
  const failed = (request: PlaywrightRequest) => {
    const r = rules.find((r) => r.route?.request() === request);
    if (
      r &&
      !r.releasing &&
      !r.done &&
      /ABORTED|CANCELLED/i.test(request.failure()?.errorText || "")
    ) {
      r.cancelled = true;
      r.cancel.resolve();
      record("cancelled", r.id);
    }
  };
  if (plan.streams.length)
    await page.addInitScript(installStreams, plan.streams);
  const socketBase = base.replace(/^http/, "ws");
  for (const feed of plan.sockets) {
    const target = socketBase + feed.url;
    await page.routeWebSocket(
      (url) => url.href === target,
      async (ws) => {
        record("socket-connected", feed.url);
        try {
          for (const msg of feed.messages) {
            await new Promise((done) => setTimeout(done, feed.intervalMs));
            if (page.isClosed()) return;
            ws.send(msg);
          }
          if (feed.interrupt)
            await ws.close({ code: 1011, reason: "Simulated disconnect" });
        } catch (e) {
          if (!page.isClosed()) unexpected = String(e);
        }
      },
    );
  }
  page.on("requestfailed", failed);
  const reads = readRules.get(page) ?? ((request) => isRead(request));
  const intercept = async (route: Route) => {
    const request = route.request(),
      url = request.url(),
      method = request.method();
    const block = (reason: "write" | "cross-origin") => {
      const item = watch.block(request, reason);
      if (item && item.impact !== "note")
        record("blocked", item.method + " " + item.target);
      return route.abort();
    };
    // Undefined when a save must not leave the page.
    const save = async () => {
      if (!send) return;
      const { pathname } = new URL(url);
      // A save may arrive although its answer is lost.
      const status = await send(route).catch(() => 0);
      if (status === undefined) return;
      if (!status) await route.abort();
      if (recent.writes.length < 50)
        recent.writes.push({
          method,
          path: pathname,
          answer: status
            ? "sent to the test server, status " + status
            : "sent to the test server, no usable answer",
        });
      record("sent", method + " " + pathname);
      return status;
    };
    if (!url.startsWith(base + "/")) {
      if (
        reads(request) &&
        URL.canParse(url) &&
        allowedOrigins.get(page)?.has(new URL(url).origin)
      )
        return route.fallback();
      if (!reads(request) && (await save()) !== undefined) return;
      return block("cross-origin");
    }
    const path = url.slice(base.length);
    const k = key(method, path);
    // Every GraphQL operation shares one address. Count the ones a rule names.
    const operations = rules.flatMap((r) =>
      r.graphql && r.method === method && r.url === path ? [r.graphql] : [],
    );
    const operation = operations.length
      ? graphqlName(request.postData())
      : undefined;
    if (!operations.length || operations.includes(operation!)) {
      counts.set(k, (counts.get(k) || 0) + 1);
      lastSent.set(k, Date.now());
    }
    let matching: Pending[];
    try {
      matching = rules.filter((rule) => {
        if (rule.method !== method) return false;
        if (rule.graphql && rule.graphql !== operation) return false;
        if (!rule.trpc) return rule.url === path;
        const rpc = trpcRead(new URL(url), rule.url, rule.trpc);
        if (!rpc) return false;
        if (rule.rpc && rule.rpc.input !== rpc.input)
          throw Error("Changed tRPC retry input");
        if (!rule.route) rule.rpc = rpc;
        return true;
      });
      if (new Set(matching.map((rule) => rule.trpc)).size > 1)
        throw Error("Multiple targeted procedures in one batch");
    } catch {
      unexpected = "Ambiguous tRPC batch or changed retry input";
      return route.abort();
    }
    const r = matching.find((r) => !r.route);
    if (r) {
      r.route = route;
      r.arrived.resolve();
      record("received", r.id);
      return;
    }
    // The server is still down when the app or the user tries again.
    if (failedSave && matching[0]?.id === failedSave.failedSave) {
      record("repeated", failedSave.failedSave);
      const reply = matching[0].response;
      if (reply.kind === "json")
        return route.fulfill({ status: reply.status, json: reply.body });
      return route.abort(reply.kind === "abort" ? reply.error : "failed");
    }
    if (matching.length) {
      unexpected = "Unplanned repeat: " + matching[0].id;
      return route.abort();
    }
    if (!reads(request)) {
      if ((await save()) !== undefined) return;
      const reply = await memory?.answer(request);
      if (recent.writes.length < 50)
        recent.writes.push({
          method,
          path: path.split("?")[0],
          answer: reply ? "made up, not saved" : "blocked",
        });
      if (!reply) return block("write");
      record("made-up answer", method + " " + path.split("?")[0]);
      return route.fulfill(reply);
    }
    if (await memory?.read(route)) return;
    return route.fallback();
  };
  await page.route("**/*", intercept);
  async function close() {
    page.off("requestfailed", failed);
    page.off("dialog", dialog);
    memory?.stop();
    await page.unroute("**/*", intercept);
    await Promise.allSettled(
      rules.filter((r) => r.route && !r.done).map((r) => r.route?.abort()),
    );
  }
  try {
    await page.goto(base + plan.path, {
      waitUntil: "domcontentloaded",
      timeout,
    });
  } catch (e) {
    await close();
    throw e;
  }
  const summary = () =>
    rules.map(({ id, route, done, cancelled, delay, fail, isolation }) => ({
      ...(isolation ? { isolation } : {}),
      id,
      state: cancelled
        ? ("cancelled" as const)
        : done
          ? ("released" as const)
          : route
            ? ("pending" as const)
            : ("waiting" as const),
      delay,
      fail,
    }));
  async function step(s: Action, override?: Reply) {
    const lookup = (id: string) => {
      const rule = rules.find((r) => r.id === id);
      if (!rule) throw Error("Unknown request " + id);
      return rule;
    };
    if (
      ["click", "doubleClick", "press", "type", "drag", "select"].includes(s.op)
    )
      await remember();
    switch (s.op) {
      case "releaseTogether": {
        if (
          new Set(s.ids).size !== s.ids.length ||
          s.ids.some((id) => {
            const r = lookup(id);
            return !r.held || r.done || r.releasing || r.cancelled;
          })
        )
          throw Error("Concurrent release needs distinct held requests");
        const outcomes = await Promise.allSettled(
          s.ids.map((id) => step({ op: "release", id })),
        );
        const failure = outcomes.find((o) => o.status === "rejected");
        if (failure) throw failure.reason;
        break;
      }
      case "upload":
        await page.locator(s.selector).setInputFiles(
          {
            name: s.name,
            mimeType: s.mime,
            buffer: Buffer.alloc(s.bytes, 65),
          },
          { timeout },
        );
        break;
      case "click":
        await page
          .locator(s.selector)
          .click({ timeout, modifiers: s.modifiers });
        break;
      case "doubleClick":
        await page.locator(s.selector).dblclick({ timeout });
        break;
      case "hover":
        await page.locator(s.selector).hover({ timeout });
        break;
      case "select":
        // A person cannot choose without focusing the field first.
        await page.locator(s.selector).focus({ timeout });
        await page.locator(s.selector).selectOption(s.value, { timeout });
        break;
      case "reload":
        await page.reload({ waitUntil: "domcontentloaded", timeout });
        break;
      case "fill":
        await page.locator(s.selector).fill(s.value, { timeout });
        break;
      case "press":
        if (s.selector)
          await page.locator(s.selector).press(s.key, { timeout });
        else await page.keyboard.press(s.key);
        break;
      case "type":
        await page.keyboard.type(s.text);
        break;
      case "scroll": {
        // A real wheel over the element, so the page decides what moves.
        await page.locator(s.selector).hover({ timeout });
        const from = await page.evaluate(scrolled);
        await page.mouse.wheel(s.x, s.y);
        let at = from,
          still = 0;
        for (const end = Date.now() + 1500; still < 3 && Date.now() < end;) {
          await new Promise((done) => setTimeout(done, 50));
          const now = await page.evaluate(scrolled);
          still = now.x === at.x && now.y === at.y ? still + 1 : 0;
          at = now;
        }
        recent.scrolled = {
          x: at.x - from.x,
          y: at.y - from.y,
          left: await page
            .locator(s.selector)
            .evaluate(scrollLeft, { x: s.x, y: s.y }, { timeout }),
        };
        break;
      }
      case "drag": {
        const source = page.locator(s.selector);
        await source.hover({ timeout });
        const start = await source.boundingBox({ timeout });
        if (!start) throw Error("Nothing to drag at " + s.selector);
        await page.mouse.down();
        try {
          let end = {
            x: start.x + start.width / 2 + (s.by?.x ?? 0),
            y: start.y + start.height / 2 + (s.by?.y ?? 0),
          };
          if (s.to) {
            const target = page.locator(s.to);
            await target.scrollIntoViewIfNeeded({ timeout });
            const box = await target.boundingBox({ timeout });
            if (!box) throw Error("Nothing to drop on at " + s.to);
            end = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
          }
          await page.mouse.move(end.x, end.y, { steps: 12 });
          // Drag libraries choose the drop target on a move inside it.
          await page.mouse.move(end.x + 1, end.y + 1);
        } finally {
          await page.mouse.up();
        }
        break;
      }
      case "viewport":
        await page.setViewportSize({ width: s.width, height: s.height });
        break;
      case "stress":
        watch.pause();
        await page.locator(s.selector).evaluate(stress, s.profile, { timeout });
        await page.evaluate(
          () =>
            new Promise((done) =>
              requestAnimationFrame(() =>
                requestAnimationFrame(() => done(true)),
              ),
            ),
        );
        break;
      case "hold": {
        const r = lookup(s.id);
        if (r.held) throw Error("Request already held: " + s.id);
        await deadline(
          r.arrived.promise,
          timeout,
          unexpected ?? "Expected request never arrived: " + s.id,
        );
        r.held = true;
        break;
      }
      case "cancelled": {
        const r = lookup(s.id);
        if (!r.held) throw Error("Hold request before checking cancellation");
        await deadline(
          r.cancel.promise,
          timeout,
          "Cancellation not observed: " + s.id,
        );
        r.done = true;
        break;
      }
      case "release": {
        const r = lookup(s.id);
        if (!r.held || !r.route || r.done || r.cancelled)
          throw Error("Request is not pending: " + s.id);
        const reply = override ?? r.response;
        if (r.delay) await new Promise((done) => setTimeout(done, r.delay));
        if (r.cancelled) throw Error("Request cancelled: " + s.id);
        dialogs.length = 0;
        if (failedSave?.failedSave === r.id)
          early.set(
            r.id,
            (await page
              .locator(failedSave.success)
              .filter({ visible: true })
              .count()) > 0,
          );
        r.releasing = true;
        if (r.fail) await r.route.abort("failed");
        else if (reply.kind === "abort") await r.route.abort(reply.error);
        else if (reply.kind === "pass") {
          if (r.method !== "GET") throw Error("Only GET can pass through");
          if (managed) await r.route.fallback();
          else {
            const response = await r.route.fetch({ maxRedirects: 0, timeout });
            if (response.status() >= 300 && response.status() < 400)
              throw Error("Redirect refused");
            await r.route.fulfill({ response });
          }
        } else if (r.rpc && reply.kind === "json") {
          const { index, count, batch, peerURL } = r.rpc;
          // The fixture is a single wire envelope. Preserve sibling results in order.
          const item =
            reply.status >= 400
              ? {
                  error: {
                    json: {
                      message: "Injected failure",
                      code: -32603,
                      data: {
                        httpStatus: reply.status,
                        code: "INTERNAL_SERVER_ERROR",
                        path: r.trpc,
                      },
                    },
                  },
                }
              : reply.body;
          let items: unknown[] = [];
          if (count > 1) {
            try {
              const read = peerReads.get(page);
              let peers: unknown;
              if (read) peers = await read(r.route, peerURL);
              else {
                if (managed) throw Error();
                const res = await r.route.fetch({
                  url: peerURL.href,
                  maxRedirects: 0,
                  timeout,
                });
                if (!res.ok()) throw Error();
                peers = await res.json();
              }
              if (!Array.isArray(peers) || peers.length !== count - 1)
                throw Error();
              items = peers;
            } catch {
              throw Error("Unable to isolate tRPC batch peers");
            }
          }
          items.splice(index, 0, item);
          const transportStatus =
            count > 1 && reply.status >= 400 ? 207 : reply.status;
          await r.route.fulfill({
            status: transportStatus,
            json: batch ? items : item,
          });
          const previous = rules.find(
            (other) =>
              other !== r &&
              other.done &&
              other.url === r.url &&
              other.trpc === r.trpc &&
              other.rpc,
          );
          // Whitelist metadata only. Never serialize rpc.input or peerURL.
          r.isolation = {
            procedure: r.trpc!,
            batch,
            index,
            count,
            forwarded: items.length - 1,
            transportStatus,
            procedureStatus: reply.status,
            ...(previous
              ? { retryInputMatched: previous.rpc!.input === r.rpc.input }
              : {}),
          };
        } else if ([204, 205, 304].includes(reply.status))
          await r.route.fulfill({ status: reply.status });
        else if (reply.kind === "invalid-json")
          await r.route.fulfill({
            status: reply.status,
            body: '{"incomplete":',
            contentType: "application/json",
          });
        else await r.route.fulfill({ status: reply.status, json: reply.body });
        r.done = true;
        break;
      }
      case "wait": {
        if (s.text === undefined) {
          await page
            .locator(s.selector)
            .filter({ visible: true })
            .first()
            .waitFor({ state: "visible", timeout });
          break;
        }
        const end = Date.now() + timeout;
        while (true) {
          const remaining = end - Date.now();
          if (remaining <= 0)
            throw Error("Timed out waiting for " + s.selector);
          if (
            (await page.locator(s.selector).isVisible()) &&
            (
              await page.locator(s.selector).innerText({ timeout: remaining })
            ).trim() === s.text
          )
            break;
          await new Promise((done) => setTimeout(done, 20));
        }
        break;
      }
      default:
        throw Error("Unknown operation");
    }
    events.push(
      s.op +
        " " +
        ("id" in s
          ? s.id
          : "selector" in s
            ? s.selector
            : "ids" in s
              ? s.ids.join(",")
              : "width" in s
                ? s.width
                : ""),
    );
    record(s.op, "id" in s ? s.id : undefined);
  }
  async function check(expect: Assertion) {
    let expected, actual, pass;
    let problems: SaveProblem[] | undefined;
    if ("count" in expect) {
      expected = expect.count;
      actual = counts.get(key(expect.method, expect.url)) ?? 0;
      pass = actual === expected;
    } else if ("failedSave" in expect) {
      const r = rules.find((r) => r.id === expect.failedSave);
      if (!r?.done) throw Error("Release the failed request first");
      const view = before.get(r.id);
      if (!view)
        throw Error(
          "Send the form with a click or a key press before the hold",
        );
      const sent = key(r.method, r.url);
      problems = await judgeFailedSave(page, expect, {
        before: view,
        earlySuccess: early.get(r.id) ?? false,
        dialogs,
        timeout,
        sent: () => counts.get(sent) ?? 0,
        lastSent: () => lastSent.get(sent) ?? 0,
      });
      expected = "An error message, and nothing lost";
      actual = problems.length
        ? problems.map((p) => saveProblems[p]).join(". ")
        : expected;
      pass = !problems.length;
    } else if ("visible" in expect) {
      expected = expect.visible;
      const target = page.locator(expect.selector).filter({ visible: true });
      actual = await target
        .first()
        .waitFor({ state: expected ? "visible" : "hidden", timeout })
        .then(
          () => expect.visible,
          () => !expect.visible,
        );
      pass = actual === expected;
    } else {
      const target = page.locator(expect.selector);
      await target.waitFor({ state: "visible", timeout });
      if ("maxControlIssues" in expect) {
        const geometry = await page.evaluate(measureControls, {
          scope: expect.selector,
        });
        measuredControls = geometry.ids;
        if (geometry.evaluated < expect.minControls)
          throw Error(
            "Expected at least " +
              expect.minControls +
              " active controls, measured " +
              geometry.evaluated,
          );
        for (const required of expect.required) {
          const visible = await target.locator(required).evaluateAll((nodes) =>
            nodes.some(
              (n) =>
                n.checkVisibility({
                  checkOpacity: true,
                  checkVisibilityCSS: true,
                }) &&
                n.getBoundingClientRect().width > 0 &&
                n.getBoundingClientRect().height > 0 &&
                !n.closest(
                  "[aria-hidden=true],[inert],:disabled,[aria-disabled=true]",
                ),
            ),
          );
          if (!visible)
            throw Error("Required control missing or inactive: " + required);
        }
        for (const p of geometry.problems)
          issues.push({
            kind: p.kind,
            location: p.id,
            severity: p.confidence === "high" ? "error" : "warning",
            group: p.cause,
            target: p.name,
            with: p.receiver,
          });
        expected = expect.maxControlIssues;
        actual =
          expect.minSeverity === "error"
            ? issues.filter((i) => i.severity === "error").length
            : issues.length;
        pass = actual <= expected;
      } else if ("maxIssues" in expect) {
        const hits = await target.evaluate(inspect, null, { timeout });
        issues.push(...hits);
        expected = expect.maxIssues;
        actual =
          expect.minSeverity === "error"
            ? hits.filter((i) => i.severity === "error").length
            : hits.length;
        pass = actual <= expected;
      } else {
        expected = expect.text;
        // The page needs a moment after an answer. A late change must count too,
        // so the text has to stay the same for a while before it passes.
        const end = Date.now() + Math.min(timeout, 5000);
        let since = 0;
        do {
          actual = (await target.innerText({ timeout })).trim();
          if (actual !== expected) since = 0;
          else since ||= Date.now();
          pass = !!since && Date.now() - since >= 300;
          if (!pass) await new Promise((done) => setTimeout(done, 25));
        } while (!pass && (since || Date.now() < end));
      }
    }
    if (
      unexpected &&
      !("count" in expect) &&
      !(
        "failedSave" in expect &&
        unexpected === "Unplanned repeat: " + expect.failedSave
      )
    )
      throw Error(unexpected);
    const seen = observed();
    if (plan.strict) {
      const hidden = seen.blocked?.find(
        (b) =>
          b.impact === "incomplete" &&
          !(
            "count" in expect &&
            b.method === expect.method &&
            b.target === expect.url.split("?")[0]
          ),
      );
      if (hidden)
        throw Error(
          "Strict scenario blocked an undeclared request: " +
            hidden.method +
            " " +
            hidden.target +
            ". Declare it under requests.",
        );
      if (seen.pageErrors) pass = false;
    }
    return {
      name: plan.name,
      status: pass ? ("pass" as const) : ("fail" as const),
      expected,
      actual,
      events,
      timeline,
      issues,
      ...summarize(issues),
      ...(measuredControls
        ? {
            measuredControls,
            controlPolicy:
              "minSeverity" in expect && expect.minSeverity === "error"
                ? ("error" as const)
                : ("warning" as const),
          }
        : {}),
      ...(problems?.length ? { saveProblems: problems } : {}),
      requests: summary(),
      ...seen,
    };
  }
  async function privateText() {
    const found = await page
      .locator("body")
      .evaluate(hiddenText, null, { timeout });
    for (const mask of plan.mask)
      for (const el of await page.locator(mask).all())
        found.push(
          ...(await el.evaluate(hiddenText, true, { timeout }).catch(() => {
            throw Error("The page changed while hiding " + mask);
          })),
        );
    return found;
  }
  // What a user would see now. Callers must hide private text before it
  // leaves the machine.
  async function read(selector?: string) {
    const secrets = await privateText();
    const focused = await page.evaluate(focusedName);
    const text = await page
      .locator(selector ?? "body")
      .first()
      .ariaSnapshot({ timeout });
    // Again, in case something was typed or loaded in between.
    secrets.push(...(await privateText()));
    return {
      path: new URL(page.url()).pathname,
      text: hideSecrets(text, secrets),
      focused: hideSecrets(focused, secrets),
    };
  }
  // What happened since the last call.
  function news() {
    const { pageErrors = [], consoleErrors = [] } = observed();
    const errors = [...pageErrors, ...consoleErrors];
    const result = {
      errors: errors.slice(errorsShown),
      writes: recent.writes.splice(0),
      dialogs: recent.dialogs.splice(0),
      ...(recent.scrolled ? { scrolled: recent.scrolled } : {}),
    };
    errorsShown = errors.length;
    delete recent.scrolled;
    return result;
  }
  return {
    step,
    check,
    summary,
    settle: () => settle(page),
    read,
    news,
    close,
    events,
    timeline,
    observed,
    count: (method: string, url: string) => counts.get(key(method, url)) ?? 0,
  };
}
export async function executePlan(
  page: Page,
  origin: string,
  plan: Plan & { expect: Assertion },
) {
  let session,
    stage = "navigate";
  try {
    session = await openSession(page, origin, plan);
    for (const step of plan.steps) {
      stage =
        step.op +
        " " +
        ("id" in step
          ? step.id
          : "selector" in step
            ? step.selector
            : "ids" in step
              ? step.ids.join(",")
              : "width" in step
                ? step.width
                : "");
      await session.step(step);
    }
    stage = "assert";
    return await session.check(plan.expect);
  } catch (e) {
    // Extra requests already prove the failure, even if a later step got stuck.
    const { expect } = plan;
    if (
      session &&
      "count" in expect &&
      session.count(expect.method, expect.url) > expect.count
    )
      return await session.check(expect);
    return {
      name: plan.name,
      status: "error" as const,
      stage,
      error: e instanceof Error ? e.message : String(e),
      events: session?.events ?? [],
      timeline: session?.timeline ?? [],
      ...session?.observed(),
    };
  } finally {
    await session?.close();
  }
}
