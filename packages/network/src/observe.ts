import type { Page, Request } from "playwright";

export type BlockReason =
  "write" | "cross-origin" | "redirect" | "failed" | "socket";
// incomplete: the page probably needed this to render its real state.
// review: it may have mattered. note: listed, but does not change a verdict.
export type Impact = "incomplete" | "review" | "note";
export type Blocked = {
  method: string;
  target: string;
  type: string;
  reason: BlockReason;
  impact: Impact;
  count: number;
};
export type FailedResponse = {
  method: string;
  target: string;
  status: number;
  count: number;
};

const loopback = (host: string) =>
  /^(localhost|.+\.localhost|127(?:\.\d+){3}|\[::1\])$/.test(host);
const prefetch = (headers: Record<string, string>) =>
  "next-router-prefetch" in headers ||
  /prefetch/i.test(headers["sec-purpose"] ?? headers.purpose ?? "");

// Prefix match on whole path segments, so /log does not also ignore /login.
function under(value: string, prefix: string) {
  return (
    value === prefix ||
    value.startsWith(prefix.endsWith("/") ? prefix : prefix + "/")
  );
}
// A service for working together asks to join a live channel.
export const isLiveSignIn = (path: string) =>
  /(?:^|\/)(?:(?:api\/)?(?:liveblocks|pusher|ably|partykit|hocuspocus|tiptap|supabase\/realtime)(?:[-_/](?:auth|token|user-auth|channel-auth))+|broadcasting\/(?:user-)?auth)\/?$/i.test(
    path,
  );
export function impactOf(
  request: {
    url: string;
    method: string;
    type: string;
    headers: Record<string, string>;
  },
  reason: BlockReason,
  origin: string,
  ignore: string[] = [],
): Impact {
  const url = new URL(request.url);
  const own = url.origin === origin;
  const full = url.origin + url.pathname;
  if (
    ignore.some((v) =>
      v.startsWith("/") ? own && under(url.pathname, v) : under(full, v),
    ) ||
    (own && url.pathname.startsWith("/__nextjs")) ||
    request.type === "ping" ||
    prefetch(request.headers)
  )
    return "note";
  // Its sockets are closed here anyway, and the page has its data without them.
  if (reason === "write" && isLiveSignIn(url.pathname)) return "review";
  const data = ["fetch", "xhr", "eventsource"].includes(request.type);
  if (own || loopback(url.hostname)) {
    if (data || (reason === "write" && request.type === "document"))
      return "incomplete";
    return ["script", "stylesheet"].includes(request.type) ? "review" : "note";
  }
  return data ? "review" : "note";
}

// Drop query strings. They can carry tokens or private search input.
// Also embedded in generated tests.
export const cleanText = (text: string) =>
  text
    .split("\n")[0]
    .replace(/(\b(?:https?|wss?):\/\/[^\s?#"'<>]*)[?#][^\s"'<>)]*/g, "$1")
    .slice(0, 200);

export function observe(page: Page, origin: string, ignore: string[] = []) {
  const blocked = new Map<string, Blocked>();
  const failed = new Map<string, FailedResponse>();
  const exceptions = new Set<string>(),
    consoleErrors = new Set<string>();
  let paused = false;
  const name = (value: string) => {
    const url = new URL(value);
    return url.origin === origin ? url.pathname : url.origin + url.pathname;
  };
  page.on("pageerror", (error) => {
    if (!paused && exceptions.size < 20)
      exceptions.add(cleanText((error.name || "Error") + ": " + error.message));
  });
  page.on("console", (message) => {
    if (paused || message.type() !== "error" || consoleErrors.size >= 20)
      return;
    const text = message.text();
    // Chromium reports requests and sockets this tool closed. Those are listed separately.
    if (
      !/^Failed to load resource|^Access to |^WebSocket connection|^\[vite\]|^Failed to send error to Vite server/.test(
        text,
      )
    )
      consoleErrors.add(cleanText(text));
  });
  page.on("response", (response) => {
    const request = response.request();
    if (
      paused ||
      response.status() < 400 ||
      !["fetch", "xhr"].includes(request.resourceType())
    )
      return;
    const item = {
      method: request.method(),
      target: name(request.url()),
      status: response.status(),
    };
    const key = JSON.stringify(item);
    const old = failed.get(key);
    if (old) old.count++;
    else if (failed.size < 20) failed.set(key, { ...item, count: 1 });
  });
  return {
    block(request: Request, reason: BlockReason) {
      if (!/^https?:/.test(request.url())) return;
      const type = request.resourceType(),
        method = request.method();
      const impact = impactOf(
        { url: request.url(), method, type, headers: request.headers() },
        reason,
        origin,
        ignore,
      );
      const item = {
        method,
        target: name(request.url()),
        type,
        reason,
        impact,
      };
      const key = JSON.stringify(item);
      const old = blocked.get(key);
      if (old) old.count++;
      // Keep room for entries that affect the verdict.
      else if (blocked.size < 40 || impact !== "note")
        blocked.set(key, { ...item, count: 1 });
      return { ...item, count: 1 };
    },
    // Every live socket is closed. List application sockets, not dev server reloads.
    socket(value: string) {
      const url = new URL(value);
      if (
        /^\/(?:_next|_nuxt|ws$|ng-cli-ws$|sockjs-node)/.test(url.pathname) ||
        (url.pathname === "/" && url.searchParams.has("token"))
      )
        return;
      const own = url.host === new URL(origin).host;
      const target = own ? url.pathname : url.origin + url.pathname;
      const old = blocked.get(target);
      if (old) old.count++;
      else if (blocked.size < 40)
        blocked.set(target, {
          method: "GET",
          target,
          type: "websocket",
          reason: "socket",
          impact: "note",
          count: 1,
        });
    },
    // Artificial DOM changes can break a framework. Do not blame the app for those.
    pause() {
      paused = true;
    },
    summary() {
      const rank = { incomplete: 0, review: 1, note: 2 };
      return {
        ...(blocked.size
          ? {
              blocked: [...blocked.values()].sort(
                (a, b) => rank[a.impact] - rank[b.impact],
              ),
            }
          : {}),
        ...(exceptions.size ? { pageErrors: [...exceptions] } : {}),
        ...(consoleErrors.size ? { consoleErrors: [...consoleErrors] } : {}),
        ...(failed.size ? { failedResponses: [...failed.values()] } : {}),
      };
    },
  };
}
export type Observation = ReturnType<typeof observe>;
export type Observed = ReturnType<Observation["summary"]>;
// Pages opened by the local transport already have an observer.
export const observations = new WeakMap<Page, Observation>();
// Loopback origins that a project explicitly opened for GET and HEAD.
export const allowedOrigins = new WeakMap<Page, Set<string>>();
