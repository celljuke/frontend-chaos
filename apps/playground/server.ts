import { createServer } from "node:http";
import { readFileSync } from "node:fs";
export async function serve(port = 0) {
  const html = readFileSync(new URL("./index.html", import.meta.url));
  const server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://localhost");
    if (
      /^\/lab\/(search|checkout|dashboard|login|table|tags|actions|sidebar|profile|navigation|dialog|virtual|chat|contact)\/(broken|fixed)$/.test(
        u.pathname,
      )
    ) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(readFileSync(new URL("./lab.html", import.meta.url)));
      return;
    }
    if (u.pathname === "/lab-data") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end('{"ok":true}');
      return;
    }
    if (u.pathname === "/lab-outage" || u.pathname === "/lab-missing") {
      res.writeHead(u.pathname === "/lab-missing" ? 404 : 503);
      res.end();
      return;
    }
    if (u.pathname === "/lab-contact") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end("{}");
      return;
    }
    if (u.pathname === "/lab-stream") {
      res.writeHead(200, { "content-type": "text/plain" });
      res.write("Partial reply");
      setTimeout(() => res.end(), 100);
      return;
    }
    if (u.pathname === "/lab-avatar") {
      res.writeHead(200, { "content-type": "image/svg+xml" });
      res.end(
        '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="30" fill="teal"/></svg>',
      );
      return;
    }
    if (u.pathname === "/search") {
      res.writeHead(200, { "Content-Type": "application/json" });
      const q = u.searchParams.get("q");
      return setTimeout(
        () => res.end(JSON.stringify({ result: q })),
        q === "Paris" ? 1050 : 100,
      );
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(
      u.pathname === "/fixture"
        ? readFileSync(new URL("./fixture.html", import.meta.url))
        : html,
    );
  });
  await new Promise<void>((resolve, reject) =>
    server.once("error", reject).listen(port, "127.0.0.1", resolve),
  );
  const address = server.address();
  if (!address || typeof address === "string") throw Error("No TCP listener");
  return {
    origin: "http://127.0.0.1:" + address.port,
    close: () => {
      server.close();
    },
  };
}
