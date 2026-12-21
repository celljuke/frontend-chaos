import type { Page } from "playwright";
import { isIP } from "node:net";
import WebSocket from "ws";

// Next.js 16.4 transports React debug chunks for the initial render over HMR.
// Keep the browser socket simulated. Never forward browser traffic or HMR commands.
export async function allowNextDebug(
  page: Page,
  { origin, address, ca }: { origin: string; address: string; ca?: string },
) {
  const endpoint = new URL("/_next/hmr", origin);
  endpoint.protocol = endpoint.protocol === "https:" ? "wss:" : "ws:";
  await page.routeWebSocket(
    (url) =>
      url.origin === endpoint.origin && url.pathname === endpoint.pathname,
    async (route) => {
      const id = new URL(route.url()).searchParams.get("id");
      const current = await page
        .evaluate(() => (window as Window & { __next_r?: string }).__next_r)
        .catch(() => null);
      if (
        !id ||
        !/^[\w-]{1,128}$/.test(id) ||
        id !== current ||
        new URL(page.url()).origin !== origin
      )
        return route.close();
      const url = new URL(endpoint);
      url.searchParams.set("id", id);
      route.onMessage(() => {});
      const socket = new WebSocket(url, {
        origin,
        ca,
        agent: false,
        rejectUnauthorized: true,
        followRedirects: false,
        family: isIP(address),
        lookup: (_host, _options, done) => done(null, address, isIP(address)),
        handshakeTimeout: 5000,
        perMessageDeflate: false,
        maxPayload: 16 * 1024 * 1024,
      });
      const stop = () => socket.terminate();
      const timer = setTimeout(stop, 15000);
      page.once("close", stop);
      route.onClose(stop);
      socket.on("error", stop);
      socket.on("close", () => {
        clearTimeout(timer);
        page.off("close", stop);
      });
      socket.on("message", (data, binary) => {
        // Type 0, one-byte request ID length, ASCII ID, then payload. An empty payload ends the stream.
        if (
          socket.readyState !== WebSocket.OPEN ||
          !binary ||
          !Buffer.isBuffer(data) ||
          data[0] !== 0 ||
          data[1] !== id.length ||
          data.toString("utf8", 2, 2 + id.length) !== id
        )
          return;
        route.send(data);
        if (data.length === 2 + id.length) socket.close();
      });
    },
  );
}
