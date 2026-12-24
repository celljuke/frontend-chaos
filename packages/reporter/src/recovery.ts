import { cleanText } from "@frontend-chaos/network";
import type { ScanInput } from "@frontend-chaos/core";
import type { JSHandle, Page, Request, Response } from "playwright";

// What the page did about a failed request that was never retried.
export type FailureUi = {
  kind: "error-shown" | "stuck-loading" | "blank" | "silent";
  // How it was recognized. Text is a guess that needs a second look.
  via?: "marker" | "alert" | "text";
  lines?: string[];
};
// Visible lines that read like an error or a loading message.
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
      /\b(errors?|failed|failure|unable|wrong|problem|unavailable|try again|retry|reload|offline|oops|sorry)\b|\b(could|can|did|was)( not|n['’]t)\b|\bcannot\b/i,
    ).slice(0, 20),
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
export function matchRead(url: URL, origin: string, input: ScanInput) {
  if (url.origin !== (input.apiOrigin ?? origin)) return;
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
  const index = names.indexOf(input.trpc);
  if (index < 0 || names.lastIndexOf(input.trpc) !== index) return;
  try {
    const raw = JSON.parse(url.searchParams.get("input") ?? "null");
    const value = url.searchParams.get("batch") === "1" ? raw?.[index] : raw;
    return { key: JSON.stringify([input.trpc, value]), index };
  } catch {
    return;
  }
}
export async function watchRead(
  page: Page,
  origin: string,
  input: ScanInput,
  fault: boolean,
  slowMs?: number,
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
  let baselineErrors: string[] = [];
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
      visible(input.loading ?? '[aria-busy="true"],[role="progressbar"]'),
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
      baselineErrors = (await page.evaluate(noticeLines)).errors;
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
  const amount = input.failures ?? 1;
  const timeline = () => ({
    events,
    baselineCount,
    marker: input.errorMarker ? "explicit" : "generic",
    attempts: attempts.length,
    retries: Math.max(0, attempts.length - 1),
    retryDelays: attempts.slice(1).map((v, i) => v - attempts[i]),
    elapsedMs: time(),
    injections: sent.size,
  });

  const match = (req: Request) =>
    req.method() === "GET"
      ? matchRead(new URL(req.url()), origin, input)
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
  let captured = false;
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
    else
      await route.fulfill({
        status: Number(mode),
        json: { error: "Temporary test outage" },
      });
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
        if (input.graphql) return body?.data != null && !body?.errors?.length;
        const result = (Array.isArray(body) ? body[item.index] : body)?.result;
        return !!result && Object.hasOwn(result, "data");
      },
      { timeout: input.timeoutMs ?? 15000 },
    )
    .catch(() => null);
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
      if (sent.size < amount || page.isClosed()) continue;
      const now = await look().catch(() => undefined);
      if (!now) continue;
      last = now;
      if (now.kind !== "error-shown" || attempts.length !== seen) {
        shown = undefined;
        seen = attempts.length;
        if (now.kind !== "error-shown") continue;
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
    const clean = (lines: string[]) => lines.slice(0, 5).map(cleanText);
    if (text.blank) return { kind: "blank" };
    const busy = await page
      .locator(input.loading ?? '[aria-busy="true"],[role="progressbar"]')
      .filter({ visible: true })
      .count();
    if (busy) return { kind: "stuck-loading", via: "marker" };
    const alert = (
      await alerts.evaluateAll(readAlerts, { prior: baseline, generic })
    )
      .filter((a) => !a.known)
      .map((a) => a.line);
    if (alert.some((line) => line || input.errorMarker))
      return {
        kind: "error-shown",
        via: input.errorMarker ? "marker" : "alert",
        lines: clean(alert.filter(Boolean)),
      };
    const fresh = text.errors.filter((l) => !baselineErrors.includes(l));
    if (fresh.length && !input.errorMarker)
      return { kind: "error-shown", via: "text", lines: clean(fresh) };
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
    record,
    timeline,
    settleRecovery,
    injected: () => !!failed,
  };
}
