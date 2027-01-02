import { build } from "esbuild";
import { cpSync, chmodSync } from "node:fs";

// Use the actual bundle graph, including tree shaking, for release review.
async function bundle(options) {
  const audit = process.env.FC_AUDIT_BUNDLES === "1";
  const result = await build({ ...options, metafile: audit });
  if (!audit) return;
  for (const [file, output] of Object.entries(result.metafile.outputs)) {
    const thirdParty = Object.entries(output.inputs)
      .filter(
        ([path, input]) =>
          path.includes("node_modules/") && input.bytesInOutput > 0,
      )
      .map(([path]) => path);
    console.log(JSON.stringify({ file, thirdParty }));
  }
}
import "../apps/docs/build.mjs";
cpSync("tests/fixtures/fixture.html", "dist/apps/playground/fixture.html");
for (const asset of [
  "playground/index.html",
  "playground/lab.html",
  "extension/manifest.json",
  "extension/popup.html",
]) {
  cpSync("apps/" + asset, "dist/apps/" + asset);
}
await bundle({
  entryPoints: ["apps/extension/popup.ts"],
  outfile: "dist/apps/extension/popup.js",
  bundle: true,
  format: "esm",
  target: "es2022",
  tsconfig: "tsconfig.json",
});
await bundle({
  entryPoints: ["packages/playwright/src/runtime.ts"],
  outfile: "dist/standalone.mjs",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  tsconfig: "tsconfig.json",
});
chmodSync("src/cli.js", 0o755);
// Include the same browser functions with their original type annotations for .spec.ts.
import { readFileSync, writeFileSync } from "node:fs";
const typed = (module, name) => {
  const source = readFileSync("packages/" + module + ".ts", "utf8");
  const start = source.indexOf("export function " + name + "(");
  const asyncStart = source.indexOf("export async function " + name + "(");
  const offset = Math.max(start, asyncStart);
  if (offset < 0) throw Error("Missing browser function " + name);
  return source.slice(offset + 7, source.indexOf("\n}", offset) + 2);
};
writeFileSync(
  "dist/geometry-source.txt",
  [
    typed("ui/src/controls", "measureControls"),
    typed("reporter/src/probes", "readyAssets"),
    typed("ui/src/index", "stress"),
  ].join("\n"),
);
