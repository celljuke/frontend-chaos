import { allowNextDebug } from "./next-debug.js";
import { lookup } from "node:dns/promises";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { X509Certificate } from "node:crypto";
import { request as http } from "node:http";
import { request as https } from "node:https";
import { isIP } from "node:net";
import JSON5 from "json5";
import type { Browser, BrowserContext, Route } from "playwright";
import { z } from "zod/v4";
import { path } from "@frontend-chaos/core";
import { managedOrigins } from "@frontend-chaos/network";

export const configFile = "frontend-chaos.config.ts";
const file = z.string().min(1);
const schema = z.strictObject({
  origin: z.string().min(1),
  app: file.optional(),
  caFile: file.optional(),
  storageState: file.optional(),
  startPath: path.optional(),
  nextDebug: z.boolean().optional(),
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
        " (expected origin, optional app, startPath, caFile, storageState and nextDebug)",
    );
  return result.data;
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
type State = Awaited<ReturnType<BrowserContext["storageState"]>>;
function stateFor(name: string, url: URL): State {
  const raw = projectFile(name, "storageState");
  let result: State;
  try {
    const data: State = JSON.parse(raw);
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
export async function verifyProject(input: ProjectConfig) {
  const config = schema.parse(input);
  const url = new URL(config.origin);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    config.origin.replace(/\/$/, "") !== url.origin ||
    url.hostname.endsWith(".")
  )
    throw Error("Use an exact local HTTP or HTTPS origin without a path");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = await lookup(host, { all: true });
  const address = verifyAddresses(addresses.map((a) => a.address));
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
  return { origin: url.origin, address, ca, storageState };
}
type Target = Awaited<ReturnType<typeof verifyProject>>;

// Fetch only through the verified address. Keep the original host for TLS
// identity, HTTP Host and cookies. Never let a redirect select a new target.
async function forward(route: Route, target: Target) {
  const req = route.request();
  if (
    !req.url().startsWith(target.origin + "/") ||
    !["GET", "HEAD"].includes(req.method())
  )
    return route.abort();
  const url = new URL(req.url());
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
        family: isIP(target.address),
        lookup: (_host, _options, cb) =>
          cb(null, target.address, isIP(target.address)),
        signal: AbortSignal.timeout(15000),
      },
      (res) => {
        const status = res.statusCode ?? 502;
        if (status >= 300 && status < 400 && status !== 304) {
          res.resume();
          fail(Error("Redirect refused"));
          return;
        }
        const chunks: Buffer[] = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("error", fail);
        res.on("end", () => {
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
        });
      },
    );
    upstream.on("error", fail);
    upstream.end();
  });
  await route.fulfill(response);
}

export async function createLocalPage(browser: Browser, config: ProjectConfig) {
  const target = await verifyProject(config);
  const page = await browser.newPage({
    serviceWorkers: "block",
    storageState: target.storageState,
  });
  try {
    await page
      .context()
      .route("**/*", (route) =>
        forward(route, target).catch(() => route.abort().catch(() => {})),
      );
    await page.context().routeWebSocket("**/*", (ws) => ws.close());
    if (config.nextDebug) await allowNextDebug(page, target);
    managedOrigins.set(page, target.origin);
    return page;
  } catch (error) {
    await page.close();
    throw error;
  }
}
