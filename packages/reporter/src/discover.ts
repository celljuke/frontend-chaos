import type { Browser, Page, Request } from "playwright";
import type { ScanInput } from "@frontend-chaos/core";
import {
  graphqlReads,
  impactOf,
  isRead,
  procedures,
} from "@frontend-chaos/network";
import {
  createLocalPage,
  navigationHint,
  type ProjectConfig,
} from "./project.js";
import { noticeLines } from "./recovery.js";
import { digest } from "./index.js";

export type Read = {
  id: string;
  // Path only. Queries can hold private input.
  label: string;
  path: string;
  input: Pick<
    ScanInput,
    | "api"
    | "method"
    | "apiOrigin"
    | "ignoreQuery"
    | "trpc"
    | "graphql"
    | "endpoint"
  >;
};
export type Discovery = {
  problem?: string;
  ready?: string;
  reads: Read[];
  modules: string[];
  notices: string[];
};
const internal =
  /^\/(_next|_nuxt|__nextjs|_astro|_app|@|node_modules|\.vite|__vite)|\.(?:map|m?js|css|hot-update\.json)$/;

// Elements that can prove the data arrived. Generated ids are not stable.
function candidates() {
  const found: string[] = [];
  const shown = (e: Element) => {
    const r = e.getBoundingClientRect();
    return (
      r.width > 0 &&
      r.height > 0 &&
      e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
    );
  };
  for (const e of document.querySelectorAll("[data-testid],[id]")) {
    if (!shown(e) || e.closest('[aria-busy="true"],[role="alert"]')) continue;
    const test = e.getAttribute("data-testid");
    if (/loading|skeleton|spinner|error|toast/i.test((test ?? "") + e.id))
      continue;
    if (test && /^[\w-]{1,80}$/.test(test))
      found.push('[data-testid="' + test + '"]');
    else if (/^[a-zA-Z][a-zA-Z_-]{1,60}$/.test(e.id)) found.push("#" + e.id);
  }
  return [...new Set(found)].slice(0, 200);
}
async function open(
  browser: Browser,
  project: ProjectConfig,
  input: { path: string; ready?: string; loading?: string; timeoutMs: number },
) {
  const page = await createLocalPage(browser, project);
  const origin = new URL(project.origin).origin;
  const allowed = new Set([
    origin,
    ...(project.allowOrigins ?? []).map((v) => new URL(v).origin),
  ]);
  const requests: Request[] = [],
    modules = new Set<string>();
  page.on("requestfinished", async (req) => {
    const url = new URL(req.url());
    if (["script", "stylesheet"].includes(req.resourceType())) {
      if (url.origin === origin && modules.size < 8000)
        modules.add(decodeURIComponent(url.pathname));
      return;
    }
    if (
      req.method() === "HEAD" ||
      !isRead(req, project.postReads) ||
      !["fetch", "xhr"].includes(req.resourceType()) ||
      !allowed.has(url.origin) ||
      internal.test(url.pathname) ||
      "rsc" in req.headers() ||
      impactOf(
        {
          url: req.url(),
          method: req.method(),
          type: req.resourceType(),
          headers: req.headers(),
        },
        "failed",
        origin,
        project.ignoreBlocked,
      ) === "note"
    )
      return;
    requests.push(req);
  });
  // Hold data requests while looking at the page without its data. Otherwise a
  // fast response makes the marker look like it was always there.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/*", async (route) => {
    if (["fetch", "xhr"].includes(route.request().resourceType())) await held;
    await route.fallback().catch(() => {});
  });
  const close = () => {
    release();
    return page.close().catch(() => {});
  };
  const fail = (problem: string) => ({
    problem,
    requests,
    modules,
    close,
    page,
    before: [] as string[],
  });
  try {
    page.setDefaultTimeout(input.timeoutMs);
    await page.setViewportSize({ width: 1280, height: 800 });
    const target = new URL(input.path, origin);
    const response = await page.goto(target.href, {
      waitUntil: "domcontentloaded",
      timeout: Math.max(15000, input.timeoutMs),
    });
    if (!response?.ok())
      return fail(
        "The page returned HTTP " + (response?.status() ?? "unknown") + ".",
      );
    await page.waitForLoadState("load", { timeout: 3000 }).catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 200));
    const before = await page.evaluate(candidates);
    release();
    if (input.ready)
      await page
        .locator(input.ready)
        .filter({ visible: true })
        .first()
        .waitFor()
        .catch(() => {});
    await page
      .waitForLoadState("networkidle", { timeout: 5000 })
      .catch(() => {});
    await page
      .locator(input.loading ?? '[aria-busy="true"],[role="progressbar"]')
      .filter({ visible: true })
      .first()
      .waitFor({ state: "hidden", timeout: 5000 })
      .catch(() => {});
    if (new URL(page.url()).pathname !== target.pathname)
      return fail(
        "The page moved to " +
          new URL(page.url()).pathname +
          ". Check sign-in and the address.",
      );
    return { problem: undefined, requests, modules, close, page, before };
  } catch {
    return fail(navigationHint(page) ?? "The page did not finish loading.");
  }
}
export function describe(
  request: Request,
  origin: string,
  ignored: string[],
): Read[] {
  const url = new URL(request.url());
  const own = url.origin === origin;
  const read = (label: string, input: Read["input"], key: unknown): Read => ({
    id: digest(key).slice(0, 8),
    label,
    path: url.pathname,
    input,
  });
  const api = own ? {} : { apiOrigin: url.origin };
  if (request.method() === "POST") {
    const path = url.pathname + url.search;
    const names = graphqlReads(request.postData())?.map((r) => r.name) ?? [];
    return names.length && names.every(Boolean)
      ? [...new Set(names)].map((name) =>
          read(
            name!,
            { graphql: name, endpoint: url.pathname, ...api },
            own ? ["graphql", name] : ["graphql", name, url.origin],
          ),
        )
      : [
          read(
            "POST " + (own ? "" : url.origin) + url.pathname,
            { api: path, method: "POST", ...api },
            ["POST", url.href],
          ),
        ];
  }
  const endpoint = url.pathname.match(/^(.*\/trpc)\//)?.[1];
  const names = endpoint && own ? procedures(url, endpoint) : [];
  if (endpoint && names.length)
    return [...new Set(names)].map((name) =>
      read(name, { trpc: name, endpoint }, ["trpc", name]),
    );
  const operation = url.searchParams.get("operationName");
  if (own && operation && /^\w+$/.test(operation))
    return [
      read(operation, { graphql: operation, endpoint: url.pathname }, [
        "graphql",
        operation,
      ]),
    ];
  const stable = new URL(url);
  for (const key of ignored) stable.searchParams.delete(key);
  stable.searchParams.sort();
  return [
    read(
      "GET " + (own ? "" : url.origin) + url.pathname,
      {
        api: url.pathname + url.search,
        ...api,
        ...(ignored.length ? { ignoreQuery: ignored } : {}),
      },
      stable.href,
    ),
  ];
}
// Learn what the page asks for and what it looks like once it has loaded.
export async function discover(
  browser: Browser,
  project: ProjectConfig,
  input: {
    path: string;
    ready?: string;
    loading?: string;
    timeoutMs: number;
  },
): Promise<Discovery> {
  const origin = new URL(project.origin).origin;
  const first = await open(browser, project, input);
  try {
    if (first.problem)
      return {
        problem: first.problem,
        reads: [],
        modules: [...first.modules],
        notices: [],
      };
    const after = await first.page.evaluate(candidates);
    const text = await first.page.evaluate(noticeLines);
    let ready = input.ready;
    if (!ready) {
      const fresh = after.filter((s) => !first.before.includes(s));
      if (fresh.length) {
        // The marker must also be visible on the narrow check.
        await first.page.setViewportSize({ width: 375, height: 800 });
        ready = await visibleOne(first.page, fresh);
      }
    }
    // Query values that differ between two loads cannot identify a request.
    const ignored = new Set<string>();
    const urls = first.requests
      .filter((r) => r.method() === "GET")
      .map((r) => new URL(r.url()));
    if (urls.some((u) => u.search)) {
      const second = await open(browser, project, input);
      const later = second.requests.map((r) => new URL(r.url()));
      await second.close();
      for (const url of urls) {
        const same = later.filter(
          (u) => u.origin === url.origin && u.pathname === url.pathname,
        );
        if (!same.length || same.some((u) => u.search === url.search)) continue;
        for (const [key, value] of url.searchParams)
          if (same.every((u) => u.searchParams.get(key) !== value))
            ignored.add(key);
      }
    }
    const reads = new Map<string, Read>();
    for (const request of first.requests)
      for (const read of describe(
        request,
        origin,
        [...ignored].filter((k) => new URL(request.url()).searchParams.has(k)),
      ))
        if (!reads.has(read.id)) reads.set(read.id, read);
    return {
      ready,
      reads: [...reads.values()],
      modules: [...first.modules],
      notices: [...text.errors.slice(0, 20), ...text.loading],
    };
  } finally {
    await first.close();
  }
}
async function visibleOne(page: Page, selectors: string[]) {
  for (const selector of selectors.slice(0, 40))
    if (
      await page
        .locator(selector)
        .first()
        .isVisible()
        .catch(() => false)
    )
      return selector;
}
