import { createServer } from "node:http";
import { readFileSync } from "node:fs";
export async function serve(port = 0) {
  const html = readFileSync(new URL("./index.html", import.meta.url));
  const server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://localhost");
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
