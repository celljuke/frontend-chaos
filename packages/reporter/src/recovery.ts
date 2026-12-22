import type { ScanInput } from "@frontend-chaos/core";
import type { JSHandle, Page, Request, Response } from "playwright";

// Keep query inputs in memory only. tRPC may reorder or split the retry batch.
export function matchRead(url: URL, origin: string, input: ScanInput) {
  if (url.origin !== origin) return;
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
  let baseline: JSHandle<WeakMap<Element, string>> | undefined;
  let baselineCount: number | undefined;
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
        .evaluateAll((nodes, prior) => {
          const existing = prior
            ? nodes.filter(
                (n) =>
                  prior.get(n) ===
                  (n.textContent ?? "") +
                    "\0" +
                    (n.getAttribute("aria-label") ?? ""),
              ).length
            : undefined;
          return {
            error: nodes.length > 0,
            existing,
            newOrChanged:
              existing === undefined ? undefined : nodes.length - existing,
          };
        }, baseline)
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
      baselineCount = await alerts.evaluateAll((nodes, prior) => {
        for (const n of nodes)
          prior.set(
            n,
            (n.textContent ?? "") + "\0" + (n.getAttribute("aria-label") ?? ""),
          );
        return nodes.length;
      }, baseline);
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
  return {
    success,
    record,
    timeline,
    settleRecovery,
    injected: () => !!failed,
  };
}
