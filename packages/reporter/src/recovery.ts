import { cleanText, graphqlReads, peerReads } from "@frontend-chaos/network";
import { errorLines, isEmptyState } from "@frontend-chaos/ui";
import { isAnnounced } from "./announced.js";
import type { ScanInput } from "@frontend-chaos/core";
import type { JSHandle, Page, Request, Response, Route } from "playwright";

// What the page did about a failed request once it stopped retrying.
export type FailureUi = {
  kind: "error-shown" | "stuck-loading" | "blank" | "silent";
  // How it was recognized. Text is a guess that needs a second look.
  via?: "marker" | "alert" | "text";
  lines?: string[];
  // False when only sighted users can notice the error text.
  announced?: boolean;
  // Set by the check that keeps failing the request.
  retrying?: boolean;
  // Compared with a normal load of the same page. Lines stay in memory.
  data?: "missing" | "partly" | "kept" | "unknown";
  readyGone?: boolean;
  // New text that is neither a known error nor a known empty state.
  unclear?: boolean;
  empty?: boolean;
  defect?: boolean;
  // The failing page shows an empty state that a normal load does not show.
  saysEmpty?: boolean;
  // It shows a 0 where a normal load shows another number.
  zero?: boolean;
  // The start of the error message, without private text.
  message?: string;
  // Other requests in the same batch that had to fail with it.
  together?: number;
};
export type PageText = {
  lines: string[];
  media: number;
  busy: boolean;
  // Lines that only one of two normal loads showed.
  varying?: string[];
  // What the page also shows without a failure, for example some time later.
  own?: LineCounts;
};
// How often each line is on the page at once. The same message can come from
// two parts of the page, and only the second one is about the failure.
export type LineCounts = Map<string, number>;
export async function countLines(page: Page): Promise<LineCounts> {
  const found: LineCounts = new Map();
  const all = await page.evaluate(() => document.body.innerText);
  for (const line of all.split("\n")) {
    const key = same(line.trim());
    if (key) found.set(key, (found.get(key) ?? 0) + 1);
  }
  return found;
}
export function addCounts(to: LineCounts, more: LineCounts) {
  for (const [line, count] of more)
    to.set(line, Math.max(count, to.get(line) ?? 0));
  return to;
}
// Text that differs between two normal loads says nothing about a failure.
export function commonText(a: PageText, b?: PageText): PageText {
  if (!b) return a;
  const inA = new Set(a.lines.map(same)),
    inB = new Set(b.lines.map(same));
  return {
    lines: a.lines.filter((line) => inB.has(same(line))),
    varying: [
      ...a.lines.filter((line) => !inB.has(same(line))),
      ...b.lines.filter((line) => !inA.has(same(line))),
    ],
    media: Math.min(a.media, b.media),
    busy: a.busy || b.busy,
  };
}
// "0 of 0", "1-25 of 40 results" or "Page 1 of 3". It says how much is shown.
const isCounter = (line: string) =>
  /\d/.test(line) &&
  !line
    .toLowerCase()
    .replace(
      /\b(?:of|to|from|in|items?|results?|rows?|entries|records?|pages?|total|selected|showing|per)\b/g,
      "",
    )
    .match(/\p{L}/u);
export function pageText(loading: string): PageText {
  const shown = (e: Element) =>
    e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  return {
    lines: [
      ...new Set(
        document.body.innerText
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => line && line.length <= 300),
      ),
    ].slice(0, 3000),
    media: [...document.querySelectorAll("canvas,img,svg,video")].filter(shown)
      .length,
    busy: [...document.querySelectorAll(loading)].some(shown),
  };
}
export const busySelector = '[aria-busy="true"],[role="progressbar"]';
// Counters and times change on every load.
export const same = (line: string) => line.toLowerCase().replace(/\d+/g, "#");
const timeUnit =
  /\b(?:ago|ms|s|m|h|secs?|seconds?|mins?|minutes?|hrs?|hours?|days?)\b/i;
// A count of 0 looks like an empty list. "0 files" instead of "3 files" says
// something wrong, and comparing lines without their numbers does not see it.
export function fellToZero(good: string[], after: string[]) {
  const usual = new Set(good);
  const counted = new Set(
    good
      .filter((line) => /[1-9]/.test(line))
      .flatMap((line) =>
        // One entry for each number, with only that one left out.
        [...line.matchAll(/\d+/g)]
          .filter((m) => Number(m[0]) > 0)
          .map((m) => same(line) + " " + place(line, m.index)),
      ),
  );
  return after.some(
    (line) =>
      !usual.has(line) &&
      !timeUnit.test(line) &&
      [...line.matchAll(/(?<![\d:.,/-])0(?![\d:/-]|[.,]\d)/g)].some((m) =>
        counted.has(same(line) + " " + place(line, m.index)),
      ),
  );
}
const place = (line: string, index: number) =>
  line.slice(0, index).match(/\d+/g)?.length ?? 0;
// Decide what a failing page is missing. An unknown language or wording must
// not turn into a confirmed defect.
export function compareLoads(
  good: PageText,
  failing: PageText,
  readyGone: boolean,
  explicit: boolean,
): Pick<
  FailureUi,
  "data" | "readyGone" | "unclear" | "empty" | "saysEmpty" | "zero"
> {
  const before = new Set(good.lines.map(same)),
    after = new Set(failing.lines.map(same));
  const lost = [...before].filter((line) => !after.has(line));
  const changing = new Set(good.varying?.map(same));
  const varying = new Set([...changing, ...(good.own?.keys() ?? [])]);
  const added = failing.lines.filter(
    (line) => !before.has(same(line)) && !varying.has(same(line)),
  );
  const media = good.media - failing.media;
  const zero = fellToZero(
    good.lines,
    failing.lines.filter((line) => !changing.has(same(line))),
  );
  return {
    readyGone,
    ...(zero ? { zero } : {}),
    data:
      readyGone ||
      lost.length >= 3 ||
      (lost.length && lost.length >= before.size * 0.2)
        ? "missing"
        : lost.length || media > 0 || zero
          ? "partly"
          : "kept",
    unclear:
      !explicit &&
      added.some(
        (line) =>
          /\p{L}{2}/u.test(line) &&
          !isEmptyState(line) &&
          !isCounter(line) &&
          !/^(loading|please wait)\b/i.test(line),
      ),
    empty: failing.lines.some((line) => isEmptyState(line)),
    saysEmpty: added.some((line) => isEmptyState(line)),
  };
}
// Visible lines that may be an error, an empty state or a loading message.
// The patterns are broad. readNotice decides what a line really says.
export function noticeLines() {
  const pick = (expression: RegExp) => [
    ...new Set(
      document.body.innerText
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line && line.length <= 300 && expression.test(line)),
    ),
  ];
  return {
    errors: pick(
      /\b(errors?|failed|failure|unable|wrong|problem|unavailable|try again|retry|reload|offline|oops|sorry)\b|\b(could|can|did|was)( not|n['’]t)\b|\bcannot\b|\bno\b.*\bcould be\b|\bno (internet|network|connection)\b/i,
    ).slice(0, 100),
    empty: pick(
      /\b(no|none|nothing|empty|not|0|zero|find|match)\b|n['’]t\b|^all (clear|caught up)\b/i,
    ).slice(0, 100),
    loading: pick(/^(loading|please wait)\b/i).slice(0, 20),
    blank:
      !document.body.innerText.trim() &&
      ![...document.querySelectorAll("button,input,canvas,img,svg,video")].some(
        (e) =>
          e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }),
      ),
  };
}
// Runs in the page. Unless the user named the marker, skip alerts that say
// nothing or that only screen readers can find, such as a route announcer.
function readAlerts(
  nodes: Element[],
  {
    prior,
    generic,
    remember,
  }: {
    prior?: WeakMap<Element, string>;
    generic: boolean;
    remember?: boolean;
  },
) {
  const hidden = (node: Element) => {
    for (let e: Element | null = node; e;) {
      const style = getComputedStyle(e);
      const box = e.getBoundingClientRect();
      if (
        /^inset\((50|100)%\)$/.test(style.clipPath) ||
        (style.position === "absolute" &&
          /^rect\(([01]px,? ?){4}\)$/.test(style.clip)) ||
        (e === node && (box.width <= 1 || box.height <= 1)) ||
        (style.overflow !== "visible" && box.width <= 1 && box.height <= 1)
      )
        return true;
      const root = e.getRootNode();
      e = e.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
    }
    return false;
  };
  return nodes.flatMap((n) => {
    const label = n.getAttribute("aria-label") ?? "";
    const text = (n.textContent ?? "") + "\0" + label;
    if (generic && (!(n.textContent?.trim() || label.trim()) || hidden(n)))
      return [];
    const known = prior?.get(n) === text;
    if (remember) prior?.set(n, text);
    return [
      { known, line: n instanceof HTMLElement ? n.innerText.trim() : "" },
    ];
  });
}
const withoutKeys = (value: string, ignored: string[]) => {
  const url = new URL(value, "http://localhost");
  for (const key of ignored) url.searchParams.delete(key);
  url.searchParams.sort();
  return url.pathname + url.search;
};

// Keep query inputs in memory only. tRPC may reorder or split the retry batch.
export function matchRead(
  url: URL,
  origin: string,
  input: ScanInput,
  // The body of a read that is sent as a POST.
  body?: string | null,
  // The request that is being followed. A batch can hold the same read twice.
  wanted?: string,
) {
  if (url.origin !== (input.apiOrigin ?? origin)) return;
  if (body !== undefined) {
    if (input.graphql) {
      if (url.pathname !== (input.endpoint ?? "/graphql")) return;
      const reads = graphqlReads(body);
      const index = reads?.findIndex((r) => r.name === input.graphql) ?? -1;
      return index < 0
        ? undefined
        : { key: JSON.stringify(["POST", reads![index].variables]), index };
    }
    return input.method === "POST" && url.pathname + url.search === input.api
      ? { key: "POST " + body, index: 0 }
      : undefined;
  }
  if (input.method === "POST") return;
  if (input.api && input.ignoreQuery) {
    const key = withoutKeys(url.href, input.ignoreQuery);
    return key === withoutKeys(input.api, input.ignoreQuery)
      ? { key, index: 0 }
      : undefined;
  }
  if (input.api && url.pathname + url.search === input.api)
    return { key: input.api, index: 0 };
  if (
    input.graphql &&
    url.pathname === (input.endpoint ?? "/graphql") &&
    url.searchParams.get("operationName") === input.graphql
  ) {
    const params = new URLSearchParams(url.search);
    params.sort();
    return { key: params.toString(), index: 0 };
  }
  const prefix = (input.endpoint ?? "/api/trpc") + "/";
  if (!input.trpc || !url.pathname.startsWith(prefix)) return;
  const names = url.pathname.slice(prefix.length).split(",");
  try {
    const raw = JSON.parse(url.searchParams.get("input") ?? "null");
    const batch = url.searchParams.get("batch") === "1";
    if (!batch && names.length > 1) return;
    const found = names.flatMap((name, index) =>
      name === input.trpc
        ? [
            {
              key: JSON.stringify([name, batch ? raw?.[index] : raw]),
              index,
              count: names.length,
            },
          ]
        : [],
    );
    return found.find((f) => f.key === wanted) ?? found[0];
  } catch {
    return;
  }
}
type PeerRead = NonNullable<ReturnType<typeof peerReads.get>>;
// Get the real answer for a tRPC batch and put errors in some places of it.
async function failSome(
  route: Route,
  read: PeerRead,
  count: number,
  places: number[],
  status: number,
) {
  const url = new URL(route.request().url());
  const all = await read(route, url);
  if (!Array.isArray(all) || all.length !== count) throw Error();
  const wrapped = all.some(
    (r) =>
      r?.result?.data &&
      typeof r.result.data === "object" &&
      "json" in r.result.data,
  );
  const names = url.pathname.split("/").at(-1)!.split(",");
  for (const place of places) {
    const error = {
      message: "Temporary test outage",
      code: -32603,
      data: {
        code: "INTERNAL_SERVER_ERROR",
        httpStatus: status,
        path: names[place],
      },
    };
    all[place] = { error: wrapped ? { json: error } : error };
  }
  return all;
}
// Fail several reads for good in one load, and return the error messages that
// the page shows then. It cannot say which read leads to which message.
export async function failTogether(
  page: Page,
  origin: string,
  inputs: ScanInput[],
  open: () => Promise<boolean>,
  usual: PageText,
): Promise<{ line: string; announced?: boolean }[]> {
  const times: number[] = [];
  await page.route("**/*", async (route) => {
    const req = route.request();
    if (
      !["GET", "POST"].includes(req.method()) ||
      !["xhr", "fetch"].includes(req.resourceType())
    )
      return route.fallback();
    const url = new URL(req.url());
    const body = req.method() === "POST" ? req.postData() : undefined;
    const found = inputs.flatMap(
      (input) => matchRead(url, origin, input, body) ?? [],
    );
    if (!found.length) return route.fallback();
    times.push(performance.now());
    const read = peerReads.get(page);
    const count =
      "count" in found[0] && typeof found[0].count === "number"
        ? found[0].count
        : 1;
    const answers =
      read && count > 1
        ? await failSome(
            route,
            read,
            count,
            found.map((f) => f.index),
            503,
          ).catch(() => undefined)
        : undefined;
    if (page.isClosed()) return;
    await route
      .fulfill(
        answers
          ? { status: 207, json: answers }
          : { status: 503, json: { error: "Temporary test outage" } },
      )
      .catch(() => {});
  });
  if (!(await open())) return [];
  const start = performance.now();
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    const now = performance.now();
    if (now - start > 30000) break;
    const gap = times.length > 1 ? times.at(-1)! - times.at(-2)! : 0;
    if (now - (times.at(-1) ?? start) >= Math.max(6000, 2 * gap + 1500)) break;
  }
  const known = new Set(
    [
      ...usual.lines,
      ...(usual.varying ?? []),
      ...(usual.own?.keys() ?? []),
    ].map(same),
  );
  const fresh = (lines: string[]) => lines.filter((l) => !known.has(same(l)));
  const text = await page.evaluate(noticeLines);
  const found = [];
  for (const line of errorLines(fresh(text.errors), fresh(text.empty)).slice(
    0,
    5,
  ))
    found.push({
      line: cleanText(line),
      announced: await page.evaluate(isAnnounced, [line]),
    });
  return found;
}
export async function watchRead(
  page: Page,
  origin: string,
  input: ScanInput,
  fault: boolean,
  slowMs?: number,
  // Keep failing the request until the page stops asking for it.
  persistent = false,
  reference?: PageText,
) {
  let failed: Request | undefined, key: string | undefined;
  const start = performance.now();
  const time = () => Math.round(performance.now() - start);
  const attempts: number[] = [];
  const sent = new Set<Request>();
  // Keep baseline text and node identity inside the current document only.
  const alerts = page
    .locator(input.errorMarker ?? '[role="alert"]')
    .filter({ visible: true });
  const generic = !input.errorMarker;
  let baseline: JSHandle<WeakMap<Element, string>> | undefined;
  let baselineCount: number | undefined;
  let baselineLines: string[] = [];
  const events: {
    stage: string;
    ms: number;
    status?: number;
    loading?: boolean;
    error?: boolean;
    existing?: number;
    newOrChanged?: number;
  }[] = [];
  async function record(stage: string, status?: number) {
    if (events.length >= 61 && stage !== "settled" && stage !== "follow-up")
      return;
    const event = {
      stage,
      ms: time(),
      status,
      loading: undefined as boolean | undefined,
      error: undefined as boolean | undefined,
      existing: undefined as number | undefined,
      newOrChanged: undefined as number | undefined,
    };
    events.push(event);
    const prior = baseline;
    const visible = async (s: string) =>
      page
        .locator(s)
        .filter({ visible: true })
        .first()
        .isVisible()
        .catch(() => undefined);
    const [busy, state] = await Promise.all([
      visible(input.loading ?? busySelector),
      alerts
        .evaluateAll(readAlerts, { prior, generic })
        .then((found) => {
          const existing = prior
            ? found.filter((a) => a.known).length
            : undefined;
          return {
            error: found.length > 0,
            existing,
            newOrChanged:
              existing === undefined ? undefined : found.length - existing,
          };
        })
        .catch(() => undefined),
    ]);
    event.loading = busy;
    Object.assign(event, state);
  }
  async function captureBaseline() {
    try {
      baseline = await page.evaluateHandle(
        () => new WeakMap<Element, string>(),
      );
      baselineCount = (
        await alerts.evaluateAll(readAlerts, {
          prior: baseline,
          generic,
          remember: true,
        })
      ).length;
      const { errors, empty } = await page.evaluate(noticeLines);
      baselineLines = [...errors, ...empty];
      await record("before-response");
    } catch {
      baseline = undefined;
    }
  }
  async function settleRecovery() {
    await record("settled");
    const samples = events.filter((e) => e.stage === "settled");
    if (fault || slowMs || samples.some((e) => e.error || e.loading)) {
      for (const delay of [125, 250]) {
        await new Promise((resolve) => setTimeout(resolve, delay));
        await record("follow-up");
      }
      samples.push(...events.filter((e) => e.stage === "follow-up"));
    }
    const last = samples.at(-1)!;
    if (last.error === undefined || last.loading === undefined)
      return "unknown";
    if (
      last.error &&
      baselineCount &&
      last.newOrChanged === 0 &&
      last.existing
    ) {
      if (last.loading) return "persistent-loading";
      if (input.errorMarker) return "existing-error";
      return events.some((e) => e.newOrChanged)
        ? "transient-alert-cleared"
        : "unchanged-alert";
    }
    if (last.error)
      return samples.slice(-2).every((e) => e.error && e.newOrChanged !== 0)
        ? input.errorMarker
          ? "persistent-error"
          : "persistent-alert"
        : "late-alert";
    if (last.loading)
      return samples.slice(-2).every((e) => e.loading)
        ? "persistent-loading"
        : "late-loading";
    return events.some((e) => e.error)
      ? "transient-alert-cleared"
      : fault
        ? "recovered"
        : "ready";
  }
  const amount = persistent ? Infinity : (input.failures ?? 1);
  const timeline = () => ({
    events,
    baselineCount,
    marker: input.errorMarker ? "explicit" : "generic",
    attempts: attempts.length,
    retries: Math.max(0, attempts.length - 1),
    retryDelays: attempts.slice(1, 31).map((v, i) => v - attempts[i]),
    elapsedMs: time(),
    injections: sent.size,
  });

  const match = (req: Request) =>
    req.method() === "GET"
      ? matchRead(new URL(req.url()), origin, input, undefined, key)
      : req.method() === "POST"
        ? matchRead(new URL(req.url()), origin, input, req.postData())
        : undefined;
  page.on("response", (res) => {
    if (sent.has(res.request())) void record("injected-response", res.status());
  });
  page.on("requestfailed", (req) => {
    if (sent.has(req)) void record("interrupted");
  });
  page.on("request", (req) => {
    const item = match(req);
    if (!item || !["xhr", "fetch"].includes(req.resourceType())) return;
    key ??= item.key;
    if (item.key !== key) return;
    if (attempts.length < 1000) attempts.push(time());
    void record(attempts.length === 1 ? "pending" : "retry");
  });
  let captured = false,
    together = 0;
  // A page often sends many tRPC reads as one request. Only the tested one
  // should fail, because that is how one broken query looks.
  async function failOne(
    route: Route,
    item: { index: number; count?: number },
    status: number,
  ) {
    const read = peerReads.get(page);
    if (!input.trpc || !item.count || item.count < 2 || !read) return;
    try {
      return await failSome(route, read, item.count, [item.index], status);
    } catch {
      // A streamed or encoded answer cannot be changed in one place.
      together = Math.max(together, item.count - 1);
    }
  }
  await page.route("**/*", async (route) => {
    const req = route.request();
    const item = match(req);
    if (
      !item ||
      item.key !== key ||
      sent.size >= (slowMs ? 1 : amount) ||
      !["xhr", "fetch"].includes(req.resourceType())
    )
      return route.fallback();
    const first = !captured;
    captured = true;
    if (!fault && !slowMs) {
      if (first) await captureBaseline();
      return route.fallback();
    }
    failed = req;
    sent.add(req);
    if (first) await captureBaseline();
    key = item.key;
    if (slowMs) {
      await new Promise((resolve) => setTimeout(resolve, slowMs / 2));
      void record("delayed");
      await new Promise((resolve) => setTimeout(resolve, slowMs / 2));
      if (!page.isClosed()) await route.fallback();
      return;
    }
    const mode = input.fault ?? "503";
    void record("inject-" + mode);
    if (mode === "timeout" || mode === "offline")
      await route.abort(
        mode === "offline" ? "internetdisconnected" : "timedout",
      );
    else if (["invalid", "empty", "partial"].includes(mode))
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body:
          mode === "invalid" ? "{" : mode === "empty" ? "[]" : '{"data":{}}',
      });
    else {
      const answers = await failOne(route, item, Number(mode));
      if (page.isClosed()) return;
      await route.fulfill(
        answers
          ? { status: 207, json: answers }
          : {
              status: Number(mode),
              json: { error: "Temporary test outage" },
            },
      );
    }
    if (!page.isClosed()) {
      void record("after-injection");
      for (const ms of [50, 250, 750])
        setTimeout(() => {
          if (!page.isClosed()) void record("waiting-for-retry");
        }, ms).unref();
    }
  });
  const success = page
    .waitForResponse(
      async (res: Response) => {
        const req = res.request(),
          item = match(req);
        if (
          !item ||
          !res.ok() ||
          item.key !== key ||
          !["xhr", "fetch"].includes(req.resourceType()) ||
          (slowMs && req !== failed) ||
          (fault && (sent.size < amount || sent.has(req) || key !== item.key))
        )
          return false;
        if (input.api) return true;
        const body = await res.json().catch(() => null);
        if (input.graphql) {
          const reply = Array.isArray(body) ? body[item.index] : body;
          return reply?.data != null && !reply?.errors?.length;
        }
        const result = (Array.isArray(body) ? body[item.index] : body)?.result;
        // A procedure that returns nothing has no data.
        return !!result && typeof result === "object";
      },
      { timeout: input.timeoutMs ?? 15000 },
    )
    .catch(() => null);
  // A backoff at most doubles, so a longer silence means the retries ended.
  function retriesEnded() {
    if (!attempts.length) return false;
    const gap = attempts.length > 1 ? attempts.at(-1)! - attempts.at(-2)! : 0;
    return time() - attempts.at(-1)! >= Math.max(6000, 2 * gap + 1500);
  }
  // Fail every attempt, then see what the page leaves on screen.
  async function afterRetries(): Promise<FailureUi | undefined> {
    const wait = input.timeoutMs ?? 15000;
    const limit = Math.max(wait, 30000);
    let last: FailureUi | undefined,
      since = 0,
      seen = 0,
      heldLoading = false;
    while (time() < limit && !page.isClosed()) {
      // Ten attempts in a few seconds is polling, which has no last retry.
      if (last && attempts.length >= 10 && time() >= 8000) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
      if (!sent.size) {
        if (time() > wait) return;
        continue;
      }
      const now = await look().catch(() => undefined);
      if (!now) continue;
      if (now.kind !== last?.kind || attempts.length !== seen) since = time();
      seen = attempts.length;
      last = now;
      const stable = time() - since;
      if (now.kind === "error-shown") {
        if (stable >= 1500) return now;
        continue;
      }
      // Loading that outlasts an attempt covers all retries. Its end is final.
      if (now.kind === "stuck-loading")
        heldLoading ||= time() - attempts.at(-1)! > 300;
      else if (heldLoading && stable >= 2500) return now;
      if (stable >= 1500 && retriesEnded()) return now;
    }
    return last && { ...last, retrying: true };
  }
  // Wait for a retry, or for an error message that stays on screen.
  async function outcome(): Promise<{
    ok: Response | null;
    failure?: FailureUi;
  }> {
    if (!fault) return { ok: await success };
    let ok: Response | null | undefined;
    void success.then((r) => (ok = r));
    let shown: FailureUi | undefined,
      since = 0,
      seen = 0,
      last: FailureUi = { kind: "silent" };
    while (ok === undefined) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      if (page.isClosed() || !sent.size) continue;
      if (sent.size < amount && !retriesEnded()) continue;
      const now = await look().catch(() => undefined);
      if (!now) continue;
      last = now;
      if (now.kind !== "error-shown" || attempts.length !== seen) {
        shown = undefined;
        seen = attempts.length;
        if (now.kind !== "error-shown") {
          if (retriesEnded()) return { ok: null, failure: now };
          continue;
        }
      }
      if (!shown) since = performance.now();
      shown = now;
      // Leave room for an app that shows an error and then retries by itself.
      if (performance.now() - since >= 1500) return { ok: null, failure: now };
    }
    return ok || sent.size < amount ? { ok } : { ok, failure: last };
  }
  async function look(): Promise<FailureUi> {
    const text = await page.evaluate(noticeLines);
    // Text that a normal load also shows says nothing about this failure.
    const usual = new Set(reference?.lines.map(same));
    const own = reference?.own;
    const counts = own?.size ? await countLines(page) : undefined;
    // The page says this by itself, so it is not about the failed request.
    const isOwn = (line: string) =>
      !input.errorMarker &&
      !!counts &&
      line
        .split("\n")
        .map((l) => same(l.trim()))
        .filter(Boolean)
        .every((l) => own!.has(l) && (counts.get(l) ?? 0) <= own!.get(l)!);
    const clean = (lines: string[]) => lines.slice(0, 5).map(cleanText);
    if (text.blank) return { kind: "blank" };
    const busy =
      (input.loading || !reference?.busy) &&
      (await page
        .locator(input.loading ?? busySelector)
        .filter({ visible: true })
        .count());
    // Another part of the page may still load after an error is shown.
    if (busy && !persistent) return { kind: "stuck-loading", via: "marker" };
    const alert = (
      await alerts.evaluateAll(readAlerts, { prior: baseline, generic })
    )
      .filter(
        (a) =>
          !a.known && (!a.line || (!usual.has(same(a.line)) && !isOwn(a.line))),
      )
      // An empty state can use the alert role too.
      .filter(
        (a) =>
          input.errorMarker ||
          !a.line ||
          !a.line
            .split("\n")
            .filter((line) => line.trim())
            .every((line) => isEmptyState(line.trim())),
      )
      .map((a) => a.line);
    if (alert.some((line) => line || input.errorMarker))
      return {
        kind: "error-shown",
        via: input.errorMarker ? "marker" : "alert",
        lines: clean(alert.filter(Boolean)),
      };
    const isNew = (l: string) =>
      !baselineLines.includes(l) && !usual.has(same(l)) && !isOwn(l);
    const fresh = errorLines(
      text.errors.filter(isNew),
      text.empty.filter(isNew),
    );
    if (fresh.length && !input.errorMarker)
      return {
        kind: "error-shown",
        via: "text",
        lines: clean(fresh),
        announced: await page.evaluate(isAnnounced, fresh),
      };
    if (busy) return { kind: "stuck-loading", via: "marker" };
    text.loading = text.loading.filter((l) => !usual.has(same(l)) && !isOwn(l));
    if (text.loading.length)
      return {
        kind: "stuck-loading",
        via: "text",
        lines: clean(text.loading),
      };
    return { kind: "silent" };
  }
  return {
    outcome,
    afterRetries,
    text: () => page.evaluate(pageText, input.loading ?? busySelector),
    record,
    timeline,
    settleRecovery,
    injected: () => !!failed,
    together: () => together,
  };
}
