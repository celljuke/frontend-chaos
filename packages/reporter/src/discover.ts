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
  // Another page of the app asks for it too, such as the signed-in user.
  shared?: boolean;
  // Set when it is sent as one request with others.
  batch?: string;
};
export type Discovery = {
  problem?: string;
  ready?: string;
  reads: Read[];
  modules: string[];
  notices: string[];
  // It shows its own text and says nowhere that it is still loading.
  settled?: boolean;
};
const internal =
  /^\/(_next|_nuxt|__nextjs|_astro|_app|@|node_modules|\.vite|__vite)|\.(?:map|m?js|css|hot-update\.json)$/;

// Elements that can prove the data arrived. Generated ids are not stable.
function candidates() {
  // The content of the page says more about its data than the menu around it.
  const found: string[] = [],
    around: string[] = [];
  const main = document.querySelector("main,[role=main]");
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
    const list = main && !main.contains(e) ? around : found;
    if (test && /^[\w-]{1,80}$/.test(test))
      list.push('[data-testid="' + test + '"]');
    else if (/^[a-zA-Z][a-zA-Z_-]{1,60}$/.test(e.id)) list.push("#" + e.id);
  }
  return [...new Set([...found, ...around])].slice(0, 200);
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
// The content of the page without the parts that every page shows.
function mainText() {
  const main = document.querySelector("main,[role=main]");
  if (main instanceof HTMLElement) return main.innerText;
  const around = [
    ...document.querySelectorAll<HTMLElement>(
      "nav,aside,body>header,body>footer,[role=navigation],[role=banner]",
    ),
  ].map((e) => e.innerText.trim());
  return around.reduce(
    (text, part) => (part ? text.replace(part, "") : text),
    document.body.innerText,
  );
}
// Names and titles in an answer. They stay in memory.
async function valuesOf(read: Read, request: Request) {
  const response = await request.response().catch(() => null);
  let body: unknown = await response?.json().catch(() => undefined);
  if (Array.isArray(body) && (read.input.trpc || read.input.graphql)) {
    const names = read.input.trpc
      ? procedures(new URL(request.url()), read.input.endpoint)
      : (graphqlReads(request.postData())?.map((r) => r.name) ?? []);
    const index = names.indexOf(read.label);
    if (index >= 0) body = body[index];
  }
  const found: string[] = [];
  let left = 5000;
  (function collect(value: unknown) {
    if (left-- <= 0 || found.length >= 300) return;
    if (typeof value === "string") {
      const text = value.trim();
      if (text.length >= 4 && text.length <= 80 && /\p{L}{3}/u.test(text))
        found.push(text);
    } else if (value && typeof value === "object")
      Object.values(value).forEach(collect);
  })(body);
  return found;
}
// /orders and orders.list or GET /api/orders.
function namedAfter(read: Read, path: string) {
  const words = (text: string) =>
    text
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .split(/[^\p{L}]+/u)
      .filter((w) => w.length > 2 && w !== "api")
      .map((w) => w.replace(/s$/, ""));
  const own = new Set(words(path.split("?")[0]));
  return words(read.label).some((w) => own.has(w));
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
    // Only this many requests get tested, so the page's own ones come first.
    limit?: number;
    // Selectors that proved the sign-in on another page.
    markers?: string[];
    // Another page, to tell those apart from what every page asks for.
    other?: string;
    // Requests that an earlier result covers stay covered.
    keep?: (read: Read) => boolean;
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
    const settled =
      !text.loading.length &&
      !!(await first.page.evaluate(mainText)).trim() &&
      !(await visibleOne(first.page, [
        input.loading ?? '[aria-busy="true"],[role="progressbar"]',
      ]));
    let ready = input.ready;
    if (!ready) {
      const fresh = after.filter((s) => !first.before.includes(s));
      if (fresh.length) {
        // The marker must also be visible on the narrow check.
        await first.page.setViewportSize({ width: 375, height: 800 });
        ready = await visibleOne(first.page, fresh);
      }
      if (!ready && input.markers?.length) {
        await first.page.setViewportSize({ width: 375, height: 800 });
        ready = await visibleOne(first.page, input.markers);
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
    const sources = new Map<Read, Request>();
    const describeAll = (request: Request) =>
      describe(
        request,
        origin,
        [...ignored].filter((k) => new URL(request.url()).searchParams.has(k)),
      );
    for (const request of first.requests)
      for (const read of describeAll(request))
        if (!reads.has(read.id)) {
          if (read.input.trpc && new URL(request.url()).pathname.includes(","))
            read.batch = digest(request.url()).slice(0, 8);
          reads.set(read.id, read);
          sources.set(read, request);
        }
    let list = [...reads.values()];
    if (input.limit !== undefined && list.length > input.limit) {
      const elsewhere = await readsOf(input.other);
      const text = await first.page.evaluate(mainText);
      const scores = new Map<Read, number>();
      for (const [read, request] of sources) {
        read.shared = elsewhere?.has(read.id);
        const values = await valuesOf(read, request);
        scores.set(
          read,
          (input.keep?.(read) ? 20 : 0) +
            (elsewhere && !read.shared ? 5 : 0) +
            (values.some((v) => text.includes(v)) ? 4 : 0) +
            (namedAfter(read, input.path) ? 2 : 0),
        );
      }
      list = list.sort((a, b) => scores.get(b)! - scores.get(a)!);
    }
    async function readsOf(path?: string) {
      if (!path) return;
      const page = await open(browser, project, { ...input, path, ready: "" });
      const at = new URL(page.page.url());
      const found = page.requests.flatMap(describeAll).map((r) => r.id);
      await page.close();
      // A redirect back to this page would make its own requests look shared.
      return at.pathname === new URL(input.path, origin).pathname ||
        !found.length
        ? undefined
        : new Set(found);
    }
    return {
      ready,
      settled,
      reads: list,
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
