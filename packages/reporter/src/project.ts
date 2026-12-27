import { allowNextDebug } from "./next-debug.js";
import { streamProxy } from "./stream-proxy.js";
import { lookup } from "node:dns/promises";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { X509Certificate } from "node:crypto";
import { request as http } from "node:http";
import { request as https } from "node:https";
import { isIP } from "node:net";
import JSON5 from "json5";
import type { Browser, BrowserContext, Page, Request, Route } from "playwright";
import { z } from "zod/v4";
import { path } from "@frontend-chaos/core";
import {
  allowedOrigins,
  impactOf,
  isRead,
  managedOrigins,
  observations,
  observe,
  peerReads,
  readRules,
  sendSaves,
} from "@frontend-chaos/network";

export const configFile = "frontend-chaos.config.ts";
const file = z.string().min(1);
const schema = z.strictObject({
  origin: z.string().min(1),
  app: file.optional(),
  caFile: file.optional(),
  storageState: file.optional(),
  startPath: path.optional(),
  nextDebug: z.boolean().optional(),
  // Loopback APIs on another port or hostname. Reads only.
  allowOrigins: z.array(file).max(8).optional(),
  // POST paths that only read data, such as a search. GraphQL queries are known.
  postReads: z
    .array(z.string().regex(/^\/[^?#]*$/))
    .max(30)
    .optional(),
  // Blocked requests the page does not need, as a path or origin prefix.
  ignoreBlocked: z
    .array(z.string().regex(/^(?:\/|https?:\/\/)/))
    .max(30)
    .optional(),
  // Which checks keep an image. "off" wins over every flag and agent request.
  screenshots: z.enum(["failures", "all", "off"]).optional(),
  // Whether an agent gets the text of the page after each step of a session.
  // On unless storageState is set, because signed-in pages can show real data.
  pageText: z.enum(["on", "off"]).optional(),
  // The local test server that may receive saves in a session with writes
  // "real". Scans, verify and scenarios never send any.
  realSaves: file.optional(),
});
export type ProjectConfig = z.infer<typeof schema>;

// Read a static literal. An MCP client starting in a checkout must not execute project code.
export function readProject(): ProjectConfig | undefined {
  if (!existsSync(configFile)) return;
  const text = readFileSync(configFile, "utf8").trim();
  if (!/^export\s+default\s+/.test(text))
    throw Error("Expected export default { ... } in " + configFile);
  let value: unknown;
  try {
    value = JSON5.parse(
      text.replace(/^export\s+default\s+/, "").replace(/;\s*$/, ""),
    );
  } catch {
    throw Error("Use a static object literal in " + configFile);
  }
  const result = schema.safeParse(value);
  if (!result.success)
    throw Error(
      "Invalid " +
        configFile +
        " (expected origin, optional app, startPath, caFile, storageState, nextDebug, allowOrigins, postReads, ignoreBlocked, screenshots, pageText and realSaves)",
    );
  return detectNext(result.data);
}

export function detectNext(config: ProjectConfig): ProjectConfig {
  if (config.nextDebug !== undefined) return config;
  const app = config.app ?? ".";
  try {
    const pkg = JSON.parse(projectFile(app + "/package.json", "package"));
    if (pkg.dependencies?.next || pkg.devDependencies?.next)
      return { ...config, nextDebug: true };
  } catch {
    /* Config-only projects do not need a manifest. */
  }
  return config;
}

export function verifyAddresses(addresses: string[]) {
  if (
    !addresses.length ||
    !addresses.every(
      (ip) => ip === "::1" || (isIP(ip) === 4 && ip.startsWith("127.")),
    )
  )
    throw Error("All addresses for the project host must resolve to loopback");
  return addresses.find((ip) => ip === "127.0.0.1") ?? addresses[0];
}
function projectFile(name: string, kind: string) {
  try {
    const root = realpathSync(".");
    const file = realpathSync(resolve(name));
    const rel = relative(root, file);
    if (
      isAbsolute(name) ||
      isAbsolute(rel) ||
      rel === ".." ||
      rel.startsWith(".." + sep) ||
      !statSync(file).isFile()
    )
      throw Error();
    return readFileSync(file, "utf8");
  } catch {
    throw Error(
      "Expected a readable project-relative " +
        kind +
        " file inside the project",
    );
  }
}
export type State = Awaited<ReturnType<BrowserContext["storageState"]>>;
function stateFor(name: string, url: URL): State {
  const raw = projectFile(name, "storageState");
  let data: State & { frontendChaosOrigin?: string };
  try {
    data = JSON.parse(raw);
  } catch {
    throw Error("Invalid Playwright storageState JSON");
  }
  if (
    data?.frontendChaosOrigin !== undefined &&
    data.frontendChaosOrigin !== url.origin
  )
    throw Error(
      "Saved session belongs to another origin. Run frontend-chaos login again.",
    );
  return scopedState(data, url);
}
export function scopedState(data: State, url: URL): State {
  let result: State;
  try {
    const cookies = data.cookies
      .filter(
        (c) =>
          c.domain.replace(/^\./, "").toLowerCase() === url.hostname &&
          (c.expires === -1 || c.expires > Date.now() / 1000) &&
          (!c.secure || url.protocol === "https:"),
      )
      .map((c) => ({ ...c, domain: url.hostname }));
    const origins = data.origins.filter((o) => o.origin === url.origin);
    result = { cookies, origins };
  } catch {
    throw Error("Invalid Playwright storageState JSON");
  }
  if (
    !result.cookies.length &&
    !result.origins.some(
      (o) =>
        o.localStorage?.length ||
        ("indexedDB" in o && Array.isArray(o.indexedDB) && o.indexedDB.length),
    )
  )
    throw Error("No matching active cookies or origin storage in storageState");
  return result;
}
async function resolveOrigin(value: string) {
  const url = new URL(value);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    value.replace(/\/$/, "") !== url.origin ||
    url.hostname.endsWith(".")
  )
    throw Error("Use an exact local HTTP or HTTPS origin without a path");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = await lookup(host, { all: true });
  return { url, address: verifyAddresses(addresses.map((a) => a.address)) };
}
export async function verifyProject(input: ProjectConfig) {
  const config = schema.parse(input);
  const { url, address } = await resolveOrigin(config.origin);
  // Pin every extra origin to a verified loopback address too.
  const allowed = new Map<string, string>();
  for (const value of config.allowOrigins ?? []) {
    const extra = await resolveOrigin(value).catch(() => {
      throw Error(
        "allowOrigins accepts exact loopback origins only. Check " + value,
      );
    });
    if (extra.url.origin !== url.origin)
      allowed.set(extra.url.origin, extra.address);
  }
  const saves = config.realSaves?.replace(/\/$/, "");
  if (saves && saves !== url.origin && !allowed.has(saves))
    throw Error(
      "realSaves must be the project origin or one of allowOrigins. Check " +
        config.realSaves,
    );
  let ca: string | undefined;
  if (config.caFile) {
    if (url.protocol !== "https:") throw Error("caFile requires HTTPS");
    ca = projectFile(config.caFile, "caFile");
    if (ca.includes("PRIVATE KEY") || !new X509Certificate(ca).ca)
      throw Error("Provide a public CA certificate, never a private key");
  }
  const storageState = config.storageState
    ? stateFor(config.storageState, url)
    : undefined;
  const read = (request: Request) =>
    isRead(request, config.postReads) &&
    // Requests the project said it does not need stay blocked.
    (request.method() !== "POST" ||
      impactOf(
        {
          url: request.url(),
          method: "POST",
          type: request.resourceType(),
          headers: request.headers(),
        },
        "write",
        url.origin,
        config.ignoreBlocked,
      ) !== "note");
  return {
    origin: url.origin,
    address,
    ca,
    storageState,
    allowed,
    read,
    saves,
  };
}
type Target = Awaited<ReturnType<typeof verifyProject>>;

// Fetch only through the verified address. Keep the original host for TLS
// identity, HTTP Host and cookies. Never let a redirect select a new target.
const navigationErrors = new WeakMap<Page, string>();
export function navigationHint(page: Page) {
  return navigationErrors.get(page);
}
function explain(error: unknown) {
  const code = (error as NodeJS.ErrnoException)?.code ?? "";
  if (code === "ECONNREFUSED")
    return "Connection refused. Start the development server and check the port.";
  if (/CERT|TLS|SSL|ISSUER|SELF_SIGNED/.test(code))
    return "TLS verification failed. Check HTTPS, the hostname and caFile.";
  if (error instanceof Error && error.message === "Login redirect")
    return "Redirect blocked. The app requested sign-in. Your session may have expired. Run frontend-chaos login --replace and retry.";
  if (error instanceof Error && error.message === "Redirect refused")
    return "Redirect blocked. Choose a direct route or refresh the test session.";
  if (error instanceof Error && error.name === "AbortError")
    return "Server timed out. Warm the development route and retry.";
  return "Local navigation failed. Verify the server and project origin.";
}
async function forward(
  route: Route,
  target: Target,
  interactive: boolean,
  page: Page,
) {
  const request = route.request();
  const url = new URL(request.url());
  const seen = observations.get(page);
  let response;
  try {
    response = await localResponse(route, target, interactive, url);
  } catch (error) {
    if (!page.isClosed())
      seen?.block(
        request,
        error instanceof Error && /redirect/i.test(error.message)
          ? "redirect"
          : "failed",
      );
    throw error;
  }
  if (!response) {
    seen?.block(
      request,
      url.origin === target.origin || target.allowed.has(url.origin)
        ? "write"
        : "cross-origin",
    );
    return route.abort();
  }
  // A stream stays open, so it cannot be collected first. The browser reads it
  // from the server itself. A name such as app.test goes through a proxy that
  // knows only the verified addresses.
  if (response.open) return route.continue();
  await route.fulfill(response);
}
const literal = /^(localhost|127(?:\.\d+){3}|\[::1\])$/;
async function localResponse(
  route: Route,
  target: Target,
  interactive: boolean,
  url: URL,
  save = false,
) {
  const req = route.request();
  const own = new URL(req.url()).origin === target.origin;
  const address = own
    ? target.address
    : target.allowed.get(new URL(req.url()).origin);
  if (
    !address ||
    (!target.read(req) &&
      !save &&
      !(own && interactive && req.method() === "POST"))
  )
    return;
  if (url.origin !== new URL(req.url()).origin) return;
  const headers = await req.allHeaders();
  for (const key of Object.keys(headers))
    if (
      key.startsWith(":") ||
      [
        "connection",
        "content-length",
        "transfer-encoding",
        "proxy-authorization",
      ].includes(key)
    )
      delete headers[key];
  headers.host = url.host;
  headers["accept-encoding"] = "identity";
  const response = await new Promise<{
    status: number;
    headers: Record<string, string>;
    body: Buffer;
    open?: boolean;
  }>((done, fail) => {
    const send = url.protocol === "https:" ? https : http;
    const upstream = send(
      url,
      {
        agent: false,
        method: req.method(),
        headers,
        ca: target.ca,
        rejectUnauthorized: true,
        family: isIP(address),
        lookup: (_host, _options, cb) => cb(null, address, isIP(address)),
        signal: AbortSignal.timeout(15000),
      },
      (res) => {
        const status = res.statusCode ?? 502;
        if (status >= 300 && status < 400 && status !== 304) {
          res.resume();
          const location = res.headers.location;
          const dest =
            location && URL.canParse(location, url)
              ? new URL(location, url)
              : undefined;
          const login =
            target.storageState &&
            dest?.origin === target.origin &&
            /\/(?:sign-?in|login)(?:\/|$)/i.test(dest.pathname);
          fail(Error(login ? "Login redirect" : "Redirect refused"));
          return;
        }
        const chunks: Buffer[] = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("error", fail);
        const live =
          req.method() === "GET" &&
          status === 200 &&
          /^text\/event-stream\b/i.test(res.headers["content-type"] ?? "");
        if (live) {
          done({ status, headers: {}, body: Buffer.alloc(0), open: true });
          res.destroy();
          return;
        }
        const finish = () => {
          const output: Record<string, string> = {};
          for (const [k, v] of Object.entries(res.headers)) {
            if (
              v !== undefined &&
              ![
                "connection",
                "keep-alive",
                "transfer-encoding",
                "content-length",
                "upgrade",
              ].includes(k)
            )
              output[k] = Array.isArray(v) ? v.join("\n") : v;
          }
          done({ status, headers: output, body: Buffer.concat(chunks) });
        };
        res.on("end", finish);
      },
    );
    upstream.on("error", fail);
    upstream.end(
      ["GET", "HEAD"].includes(req.method())
        ? undefined
        : (req.postDataBuffer() ?? undefined),
    );
  });
  return response;
}

// Remember closed shadow trees and elements that react to a click. The page
// itself sees no difference.
function watchDom() {
  const w = window as unknown as Record<symbol, unknown>;
  const closed = new WeakMap<Element, ShadowRoot>(),
    clicked = new WeakSet<EventTarget>();
  w[Symbol.for("frontend-chaos.closed-roots")] = closed;
  w[Symbol.for("frontend-chaos.clicked")] = clicked;
  const attach = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (init) {
    const root = attach.call(this, init);
    if (init.mode === "closed") closed.set(this, root);
    return root;
  };
  const listen = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (
    this: EventTarget,
    ...args: Parameters<typeof listen>
  ) {
    if (args[0] === "click" && this instanceof Element) clicked.add(this);
    return listen.apply(this, args);
  };
}
export const createLocalPage = (browser: Browser, config: ProjectConfig) =>
  openPage(browser, config, false);
// Only the explicit, interactive login command may submit same-origin forms.
export const createLoginPage = (browser: Browser, config: ProjectConfig) =>
  openPage(browser, { ...config, storageState: undefined }, true);
export const createVerificationPage = (
  browser: Browser,
  config: ProjectConfig,
  snapshot?: State,
) => openPage(browser, { ...config, storageState: undefined }, false, snapshot);
async function openPage(
  browser: Browser,
  config: ProjectConfig,
  interactive: boolean,
  snapshot?: State,
) {
  const target = await verifyProject(config);
  if (snapshot)
    target.storageState = scopedState(snapshot, new URL(target.origin));
  const origins = new Map([[target.origin, target.address], ...target.allowed]);
  const proxy =
    target.ca ||
    [...origins.keys()].some((o) => !literal.test(new URL(o).hostname))
      ? await streamProxy(origins)
      : undefined;
  const page = await browser
    .newPage({
      serviceWorkers: "block",
      storageState: target.storageState,
      // The browser does not know caFile. Everything it asks for by itself goes
      // through the proxy, to an address whose certificate was just verified.
      ...(proxy
        ? { proxy: { server: proxy.server }, ignoreHTTPSErrors: true }
        : {}),
    })
    .catch((error) => {
      proxy?.close();
      throw error;
    });
  if (proxy) page.once("close", () => proxy.close());
  await page.addInitScript(watchDom);
  observations.set(page, observe(page, target.origin, config.ignoreBlocked));
  readRules.set(page, target.read);
  allowedOrigins.set(page, new Set(target.allowed.keys()));
  try {
    await page.context().route("**/*", (route) =>
      forward(route, target, interactive, page).catch((error) => {
        if (route.request().isNavigationRequest())
          navigationErrors.set(page, explain(error));
        return route.abort().catch(() => {});
      }),
    );
    await page.context().routeWebSocket("**/*", (ws) => {
      observations.get(page)?.socket(ws.url());
      return ws.close();
    });
    if (config.nextDebug) await allowNextDebug(page, target);
    peerReads.set(page, async (route, url) => {
      const res = await localResponse(route, target, false, url);
      if (!res || res.open || res.status < 200 || res.status >= 300)
        throw Error("Peer read failed");
      return JSON.parse(res.body.toString());
    });
    if (target.saves)
      sendSaves.set(page, async (route) => {
        const request = route.request(),
          url = new URL(request.url());
        if (
          url.origin !== target.saves ||
          !["fetch", "xhr"].includes(request.resourceType()) ||
          impactOf(
            {
              url: request.url(),
              method: request.method(),
              type: request.resourceType(),
              headers: request.headers(),
            },
            "write",
            target.origin,
            config.ignoreBlocked,
          ) === "note"
        )
          return;
        const response = await localResponse(route, target, false, url, true);
        if (!response) return;
        await route.fulfill(response);
        return response.status;
      });
    managedOrigins.set(page, target.origin);
    return page;
  } catch (error) {
    await page.close();
    throw error;
  }
}
