import { test, expect } from "vitest";
import { chromium } from "playwright";
import { verifyProject, verifyAddresses } from "frontend-chaos/project";
import { execute } from "../../dist/packages/reporter/src/index.js";
import { execFileSync } from "node:child_process";
import { createServer } from "node:https";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
function temp(t) {
  mkdirSync(".frontend-chaos", { recursive: true });
  const dir = mkdtempSync(".frontend-chaos/project-");
  t.onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return (name) => join(dir, name);
}
test("rejects mixed DNS, remote targets and unrelated storage", async (t) => {
  expect(() => verifyAddresses(["127.0.0.1", "192.0.2.1"])).toThrow(/loopback/);
  expect(verifyAddresses(["::1", "127.0.0.1"])).toBe("127.0.0.1");
  await expect(verifyProject({ origin: "http://192.0.2.1" })).rejects.toThrow(
    /loopback/,
  );
  const storageState = temp(t)("state.json");
  writeFileSync(
    storageState,
    JSON.stringify({
      cookies: [],
      origins: [
        {
          origin: "https://localhost:4433",
          localStorage: [{ name: "x", value: "test" }],
        },
      ],
    }),
  );
  await expect(
    verifyProject({ origin: "https://localhost", storageState }),
  ).rejects.toThrow(/No matching/);
  await expect(
    verifyProject({
      origin: "https://localhost",
      storageState: "../state.json",
    }),
  ).rejects.toThrow(/project-relative/);
});
test("local HTTPS uses the configured CA and scoped browser session", async (t) => {
  const file = temp(t),
    caFile = file("public.pem"),
    key = file("private.pem"),
    storageState = file("state.json");
  const host = process.env.FC_TEST_HOST || "127.0.0.1";
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=app.frontend-chaos.test",
      "-addext",
      "basicConstraints=critical,CA:TRUE",
      "-addext",
      "subjectAltName=DNS:app.frontend-chaos.test,IP:127.0.0.1",
      "-out",
      caFile,
      "-keyout",
      key,
    ],
    { stdio: "ignore" },
  );
  const server = createServer(
    { cert: readFileSync(caFile), key: readFileSync(key) },
    (req, res) => {
      if (req.url === "/redirect") {
        res.writeHead(302, { location: "/" });
        res.end();
        return;
      }
      res.setHeader("content-type", "text/html");
      res.end(
        req.headers.cookie === "session=synthetic"
          ? '<main></main><script>document.querySelector("main").textContent=localStorage.theme</script>'
          : "missing",
      );
    },
  );
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.onTestFinished(() => server.close());
  const origin = "https://" + host + ":" + server.address().port;
  const cookie = {
    name: "session",
    value: "synthetic",
    domain: host,
    path: "/",
    expires: -1,
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
  };
  writeFileSync(
    storageState,
    JSON.stringify({
      cookies: [cookie, { ...cookie, domain: "other.test" }],
      origins: [{ origin, localStorage: [{ name: "theme", value: "blue" }] }],
    }),
  );
  const project = { origin, caFile, storageState };
  expect((await verifyProject(project)).storageState.cookies).toHaveLength(1);
  const browser = await chromium.launch();
  t.onTestFinished(() => browser.close());
  const plan = {
    name: "local",
    path: "/",
    expect: { selector: "main", text: "blue" },
  };
  const result = await execute(browser, origin, plan, { project });
  expect(result.status, JSON.stringify(result)).toBe("pass");
  expect(readFileSync(join(result.dir, "report.json"), "utf8")).not.toContain(
    "synthetic",
  );
  await expect(
    execute(browser, origin, plan, { project, trace: true }),
  ).rejects.toThrow(/Tracing/);
  expect(
    (await execute(browser, origin, plan, { project: { origin } })).status,
  ).toBe("error");
  expect(
    (
      await execute(
        browser,
        origin,
        { ...plan, path: "/redirect" },
        { project },
      )
    ).status,
  ).toBe("error");
}, 20000);
