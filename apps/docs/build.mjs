import { marked } from "marked";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
const root = new URL("../../", import.meta.url);
const output = new URL("dist/apps/docs/", root);
mkdirSync(output, { recursive: true });
for (const [file, out] of [
  ["README.md", "index.html"],
  ["apps/docs/PLAN.md", "plan.html"],
]) {
  const html = marked.parse(readFileSync(new URL(file, root), "utf8"), {
    gfm: true,
  });
  writeFileSync(
    new URL(out, output),
    `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Frontend Chaos · Documentation</title><style>body{font:17px/1.55 system-ui;max-width:920px;margin:4em auto;padding:0 1em;color:#182638}a{color:#075eb7}pre{background:#101827;color:#d9efff;padding:18px;overflow:auto}td,th{padding:8px;border-bottom:1px solid #ccd}table{display:block;overflow:auto}code{font-size:.9em}h2{margin-top:2em}</style><nav><a href="index.html">Usage</a> · <a href="plan.html">Plan</a></nav>` +
      html
        .replace(
          /<h2>([^<]+)<\/h2>/g,
          (_, label) =>
            '<h2 id="' +
            label.toLowerCase().replaceAll(" ", "-") +
            '">' +
            label +
            "</h2>",
        )
        .replace(
          /href="(?!http|#)([^"]+)"/g,
          'href="https://github.com/celljuke/frontend-chaos/blob/main/' +
            (file === "README.md" ? "" : "apps/docs/") +
            '$1"',
        ),
  );
}
