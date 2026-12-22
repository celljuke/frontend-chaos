import type { ScanInput } from "@frontend-chaos/core";
import type { Page, Request, Response } from "playwright";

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
  const events: {
    stage: string;
    ms: number;
    status?: number;
    loading?: boolean;
    error?: boolean;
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
    };
    events.push(event);
    const visible = async (s: string) =>
      page
        .locator(s)
        .filter({ visible: true })
        .first()
        .isVisible()
        .catch(() => undefined);
    [event.loading, event.error] = await Promise.all([
      visible(input.loading ?? '[aria-busy="true"],[role="progressbar"]'),
      visible(input.errorMarker ?? '[role="alert"]'),
    ]);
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
    if (last.error)
      return samples.slice(-2).every((e) => e.error)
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
  if (fault || slowMs)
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
      failed = req;
      sent.add(req);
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
