// Lets the browser itself read an open event stream from a local name such as
// app.test. The proxy only connects to the loopback addresses that were
// verified for the project, so no name can lead anywhere else.
import { createServer, request as http } from "node:http";
import { connect } from "node:net";
import type { AddressInfo, Socket } from "node:net";

export async function streamProxy(addresses: Map<string, string>) {
  // Host and port of every allowed origin.
  const allowed = new Map(
    [...addresses].map(([origin, address]) => {
      const url = new URL(origin);
      const port = Number(url.port) || (url.protocol === "https:" ? 443 : 80);
      return [url.hostname + ":" + port, { address, port }];
    }),
  );
  const sockets = new Set<Socket>();
  const keep = (socket: Socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => socket.destroy());
  };
  const server = createServer((req, res) => {
    const url = URL.canParse(req.url ?? "") ? new URL(req.url!) : undefined;
    const to =
      url?.protocol === "http:"
        ? allowed.get(url.hostname + ":" + (url.port || 80))
        : undefined;
    if (!url || !to || req.method !== "GET") {
      res.writeHead(403).end();
      return;
    }
    const { "proxy-connection": _, ...headers } = req.headers;
    const upstream = http(
      {
        host: to.address,
        port: to.port,
        path: url.pathname + url.search,
        headers,
        agent: false,
      },
      (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        res.flushHeaders();
        answer.pipe(res);
      },
    );
    upstream.on("error", () => res.destroy());
    res.on("close", () => upstream.destroy());
    upstream.end();
  });
  server.on("connection", keep);
  // The certificate was verified at this address before the browser is sent here.
  server.on("connect", (req, client: Socket, first: Buffer) => {
    const to = allowed.get(req.url ?? "");
    if (!to) {
      client.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      return;
    }
    const upstream = connect(to.port, to.address, () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (first.length) upstream.write(first);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    keep(upstream);
    client.on("close", () => upstream.destroy());
    upstream.on("close", () => client.destroy());
  });
  await new Promise<void>((done, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", done);
  });
  server.unref();
  return {
    server: "http://127.0.0.1:" + (server.address() as AddressInfo).port,
    close() {
      server.close();
      for (const socket of sockets) socket.destroy();
    },
  };
}
