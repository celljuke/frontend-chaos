// Exercise both prerequisites even if one fails. Never download a browser here.
import { createServer } from "node:net";
import { once } from "node:events";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";

const version = (file) => JSON.parse(readFileSync(file, "utf8")).version;
const report = {
  commit: execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim(),
  package: version("package.json"),
  node: process.version,
  platform: process.platform + "-" + process.arch,
  pnpm: process.env.npm_config_user_agent?.split(" ")[0],
  playwright: version("node_modules/playwright/package.json"),
  lockSha256: createHash("sha256")
    .update(readFileSync("pnpm-lock.yaml"))
    .digest("hex"),
};

async function check(probe) {
  try {
    return { ok: true, detail: await probe() };
  } catch (error) {
    process.exitCode = 1;
    return { ok: false, detail: error.message.split("\n")[0] };
  }
}

report.loopback = await check(async () => {
  const server = createServer();
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    return "Bound an ephemeral IPv4 port";
  } finally {
    if (server.listening) server.close();
  }
});
report.chromium = await check(async () => {
  const browser = await chromium.launch({ timeout: 15000 });
  try {
    return browser.version();
  } finally {
    await browser.close();
  }
});
console.log(JSON.stringify(report, null, 2));
