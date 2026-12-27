import { createServer } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { execFile } from "node:child_process";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

const cli = resolve("src/cli.js");
// Serves small pages and runs the real command on them in an empty project.
export async function setup(t, pages, config = {}) {
  const dir = mkdtempSync(join(tmpdir(), "fc-verify-"));
  t.onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const writes = [];
  const server = createServer(async (req, res) => {
    const path = req.url.split("?")[0];
    if (req.method !== "GET") {
      let body = "";
      for await (const chunk of req) body += chunk;
      writes.push({ path, body });
    }
    const page = pages[path];
    res.setHeader("content-type", page ? "text/html" : "application/json");
    if (page)
      return res.end(
        '<!doctype html><html lang="en"><title>t</title><style>button{min-width:120px;min-height:48px}</style><body><main>' +
          page +
          "</main>",
      );
    // Echo a search, so that two searches can have different results.
    const word = new URL(req.url, "http://x").searchParams.get("q");
    if (word !== null)
      return res.end(JSON.stringify([{ name: "Found " + word }]));
    if (path === "/api/state") return res.end('{"ok":true}');
    res.end(
      path === "/graphql"
        ? '{"data":{"orders":[{"name":"Order one"}]}}'
        : '[{"name":"Order one"}]',
    );
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.onTestFinished(() => server.close());
  const origin = "http://127.0.0.1:" + server.address().port;
  writeFileSync(
    join(dir, "frontend-chaos.config.ts"),
    "export default " + JSON.stringify({ origin, ...config }),
  );
  const run = (...args) =>
    new Promise((done) =>
      execFile(
        process.execPath,
        [cli, ...args],
        { cwd: dir, encoding: "utf8", maxBuffer: 1e7 },
        (error, stdout, stderr) =>
          done({ code: error?.code ?? 0, stdout, stderr }),
      ),
    );
  const verify = async (...args) => {
    const out = await run("verify", "--json", ...args);
    if (!out.stdout) throw Error(out.stderr);
    const result = JSON.parse(out.stdout);
    return {
      ...result,
      code: out.code,
      find: (part) => result.items.find((i) => i.id.includes(part)),
    };
  };
  return { dir, origin, writes, pages, run, verify };
}
