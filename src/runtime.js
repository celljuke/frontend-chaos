import { stress, inspect } from "../extension/ui.js";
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
function signal() {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
export function decisions(seed, requests) {
  let n = seed >>> 0;
  const next = () =>
    (n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296;
  return requests.map((r) => ({
    delay: r.delayMs + Math.floor(next() * (r.jitterMs + 1)),
    fail: next() < r.failureRate,
  }));
}
// Synthetic browser streams let the UI consume chunks before the connection breaks.
function installStreams(feeds) {
  const original = window.fetch;
  window.fetch = async function (input, init) {
    const url = new URL(
      input instanceof Request ? input.url : String(input),
      document.baseURI,
    );
    const feed = feeds.find((f) => location.origin + f.url === url.href);
    if (!feed) return original.call(this, input, init);
    const signal = init?.signal ?? input?.signal;
    signal?.throwIfAborted();
    let offset = 0;
    const body = new ReadableStream({
      async pull(controller) {
        await new Promise((done) => setTimeout(done, feed.intervalMs));
        if (signal?.aborted) return controller.error(signal.reason);
        if (offset < feed.messages.length)
          controller.enqueue(new TextEncoder().encode(feed.messages[offset++]));
        else if (feed.interrupt)
          controller.error(new TypeError("Simulated stream interruption"));
        else controller.close();
      },
    });
    return new Response(body, {
      headers: { "Content-Type": "text/event-stream" },
    });
  };
}
export async function openSession(page, origin, plan) {
  const base = localOrigin(origin),
    timeout = plan.timeoutMs,
    started = Date.now();
  const events = [],
    timeline = [],
    counts = new Map(),
    issues = [];
  const choices = decisions(plan.seed, plan.requests);
  const rules = plan.requests.map((r, i) => ({
    ...r,
    ...choices[i],
    arrived: signal(),
    cancel: signal(),
  }));
  const key = (method, url) => method + " " + url;
  const record = (event, id) =>
    timeline.push({ event, id, ms: Date.now() - started });
  let unexpected;
  const failed = (request) => {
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
          if (!page.isClosed()) unexpected = e.message;
        }
      },
    );
  }
  page.on("requestfailed", failed);
  const intercept = async (route) => {
    const request = route.request(),
      url = request.url(),
      method = request.method();
    if (!url.startsWith(base + "/")) return route.abort();
    const path = url.slice(base.length);
    const k = key(method, path);
    counts.set(k, (counts.get(k) || 0) + 1);
    const matching = rules.filter((r) => r.url === path && r.method === method);
    const r = matching.find((r) => !r.route);
    if (r) {
      r.route = route;
      r.arrived.resolve();
      record("received", r.id);
      return;
    }
    if (matching.length) {
      unexpected = "Unplanned repeat: " + matching[0].id;
      return route.abort();
    }
    if (method !== "GET" && method !== "HEAD") return route.abort();
    return route.fallback();
  };
  await page.route("**/*", intercept);
  async function close() {
    page.off("requestfailed", failed);
    await page.unroute("**/*", intercept);
    await Promise.allSettled(
      rules.filter((r) => r.route && !r.done).map((r) => r.route.abort()),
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
    rules.map(({ id, route, done, cancelled, delay, fail }) => ({
      id,
      state: cancelled
        ? "cancelled"
        : done
          ? "released"
          : route
            ? "pending"
            : "waiting",
      delay,
      fail,
    }));
  async function step(s, override) {
    const r = rules.find((r) => r.id === s.id);
    if (s.id && !r) throw Error("Unknown request " + s.id);
    const target = s.selector ? page.locator(s.selector) : null;
    switch (s.op) {
      case "upload":
        await target.setInputFiles(
          { name: s.name, mimeType: s.mime, buffer: Buffer.alloc(s.bytes, 65) },
          { timeout },
        );
        break;
      case "click":
        await target.click({ timeout });
        break;
      case "fill":
        await target.fill(s.value, { timeout });
        break;
      case "press":
        await target.press(s.key, { timeout });
        break;
      case "viewport":
        await page.setViewportSize({ width: s.width, height: s.height });
        break;
      case "stress":
        await target.evaluate(stress, s.profile, { timeout });
        await page.evaluate(
          () =>
            new Promise((done) =>
              requestAnimationFrame(() =>
                requestAnimationFrame(() => done(true)),
              ),
            ),
        );
        break;
      case "hold":
        if (r.held) throw Error("Request already held: " + s.id);
        await deadline(
          r.arrived.promise,
          timeout,
          "Expected request never arrived: " + s.id,
        );
        r.held = true;
        break;
      case "cancelled":
        if (!r.held) throw Error("Hold request before checking cancellation");
        await deadline(
          r.cancel.promise,
          timeout,
          "Cancellation not observed: " + s.id,
        );
        r.done = true;
        break;
      case "release": {
        if (!r.held || !r.route || r.done || r.cancelled)
          throw Error("Request is not pending: " + s.id);
        const reply = override ?? r.response;
        if (r.delay) await new Promise((done) => setTimeout(done, r.delay));
        if (r.cancelled) throw Error("Request cancelled: " + s.id);
        r.releasing = true;
        if (r.fail || reply.kind === "abort")
          await r.route.abort(r.fail ? "failed" : reply.error);
        else if (reply.kind === "pass") {
          if (r.method !== "GET") throw Error("Only GET can pass through");
          const response = await r.route.fetch({ maxRedirects: 0, timeout });
          if (response.status() >= 300 && response.status() < 400)
            throw Error("Redirect refused");
          await r.route.fulfill({ response });
        } else if ([204, 205, 304].includes(reply.status))
          await r.route.fulfill({ status: reply.status });
        else await r.route.fulfill({ status: reply.status, json: reply.body });
        r.done = true;
        break;
      }
      case "wait": {
        const end = Date.now() + timeout;
        while (true) {
          const remaining = end - Date.now();
          if (remaining <= 0)
            throw Error("Timed out waiting for " + s.selector);
          if (
            (await target.isVisible()) &&
            (await target.innerText({ timeout: remaining })).trim() === s.text
          )
            break;
          await new Promise((done) => setTimeout(done, 20));
        }
        break;
      }
      default:
        throw Error("Unknown operation");
    }
    events.push(s.op + " " + (s.id ?? s.selector ?? s.width));
    record(s.op, s.id);
  }
  async function check(expect) {
    let expected, actual, pass;
    if ("count" in expect) {
      expected = expect.count;
      actual = counts.get(key(expect.method, expect.url)) ?? 0;
      pass = actual === expected;
    } else {
      const target = page.locator(expect.selector);
      await target.waitFor({ state: "visible", timeout });
      if ("maxIssues" in expect) {
        const hits = await target.evaluate(inspect, null, { timeout });
        issues.push(...hits);
        expected = expect.maxIssues;
        actual = hits.length;
        pass = actual <= expected;
      } else {
        expected = expect.text;
        actual = (await target.innerText({ timeout })).trim();
        pass = expected === actual;
      }
    }
    if (unexpected && !("count" in expect)) throw Error(unexpected);
    return {
      name: plan.name,
      status: pass ? "pass" : "fail",
      expected,
      actual,
      events,
      timeline,
      issues,
      requests: summary(),
    };
  }
  return { step, check, summary, close, events, timeline };
}
export async function executePlan(page, origin, plan) {
  let session,
    stage = "navigate";
  try {
    session = await openSession(page, origin, plan);
    for (const step of plan.steps) {
      stage = step.op + " " + (step.id ?? step.selector ?? step.width);
      await session.step(step);
    }
    stage = "assert";
    return await session.check(plan.expect);
  } catch (e) {
    return {
      name: plan.name,
      status: "error",
      stage,
      error: e.message,
      events: session?.events ?? [],
      timeline: session?.timeline ?? [],
    };
  } finally {
    await session?.close();
  }
}
