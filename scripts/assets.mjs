import { build } from "esbuild";
import { cpSync, chmodSync } from "node:fs";
import "../apps/docs/build.mjs";
cpSync("tests/fixtures/fixture.html", "dist/apps/playground/fixture.html");
for (const asset of [
  "playground/index.html",
  "extension/manifest.json",
  "extension/popup.html",
]) {
  cpSync("apps/" + asset, "dist/apps/" + asset);
}
await build({
  entryPoints: ["apps/extension/popup.ts"],
  outfile: "dist/apps/extension/popup.js",
  bundle: true,
  format: "esm",
  target: "es2022",
  tsconfig: "tsconfig.json",
});
await build({
  entryPoints: ["packages/playwright/src/runtime.ts"],
  outfile: "dist/standalone.mjs",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  tsconfig: "tsconfig.json",
});
chmodSync("src/cli.js", 0o755);
