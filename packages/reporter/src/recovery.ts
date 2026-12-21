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
  const match = (req: Request) =>
    req.method() === "GET"
      ? matchRead(new URL(req.url()), origin, input)
      : undefined;
  if (fault || slowMs)
    await page.route("**/*", async (route) => {
      const req = route.request();
      const item = match(req);
      if (!item || failed || !["xhr", "fetch"].includes(req.resourceType()))
        return route.fallback();
      failed = req;
      key = item.key;
      if (slowMs) {
        await new Promise((resolve) => setTimeout(resolve, slowMs));
        if (!page.isClosed()) await route.fallback();
        return;
      }
      await route.fulfill({
        status: 503,
        json: { error: "Temporary test outage" },
      });
    });
  const success = page
    .waitForResponse(
      async (res: Response) => {
        const req = res.request(),
          item = match(req);
        if (
          !item ||
          !res.ok() ||
          !["xhr", "fetch"].includes(req.resourceType()) ||
          (slowMs && req !== failed) ||
          (fault && (!failed || req === failed || key !== item.key))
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
  return { success, injected: () => !!failed };
}
