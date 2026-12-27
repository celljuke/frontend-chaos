import type { Feed, Rule } from "@frontend-chaos/core";
export function localOrigin(value: string) {
  const u = new URL(value);
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(u.hostname) ||
    !["http:", "https:"].includes(u.protocol) ||
    value.replace(/\/$/, "") !== u.origin
  )
    throw Error("Use a loopback origin like http://localhost:3000");
  return u.origin;
}
export function decisions(seed: number, requests: Rule[]) {
  let n = seed >>> 0;
  const next = () =>
    (n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296;
  return requests.map((r) => ({
    delay: r.delayMs + Math.floor(next() * (r.jitterMs + 1)),
    fail: next() < r.failureRate,
  }));
}
// Synthetic browser streams let the UI consume chunks before the connection breaks.
export function installStreams(feeds: Feed[]) {
  const original = window.fetch;
  window.fetch = async function (input, init) {
    const url = new URL(
      input instanceof Request ? input.url : String(input),
      document.baseURI,
    );
    const feed = feeds.find((f) => location.origin + f.url === url.href);
    if (!feed) return original.call(window, input, init);
    const signal =
      init?.signal ?? (input instanceof Request ? input.signal : undefined);
    signal?.throwIfAborted();
    let offset = 0;
    const body = new ReadableStream({
      async pull(controller) {
        await new Promise((done) => setTimeout(done, feed.intervalMs));
        if (signal?.aborted) return controller.error(signal.reason);
        if (offset < feed.messages.length)
          controller.enqueue(new TextEncoder().encode(feed.messages[offset++]));
        else if (feed.interrupt)
          controller.error(new TypeError("Simulated stream interruption"));
        else controller.close();
      },
    });
    return new Response(body, {
      headers: { "Content-Type": "text/event-stream" },
    });
  };
}

// Only pages created with the pinned project transport can use a custom host.
export const managedOrigins = new WeakMap<import("playwright").Page, string>();
export * from "./graphql.js";
// Sends one save to the test server that the project named under realSaves.
// Returns the status, or undefined when this save must not be sent.
export const sendSaves = new WeakMap<
  import("playwright").Page,
  (route: import("playwright").Route) => Promise<number | undefined>
>();
export { remember } from "./remember.js";
export { procedures, trpcRead, peerReads } from "./trpc.js";
export {
  isLiveSignIn,
  observe,
  impactOf,
  cleanText,
  observations,
  allowedOrigins,
  type Blocked,
  type FailedResponse,
  type Observed,
} from "./observe.js";
