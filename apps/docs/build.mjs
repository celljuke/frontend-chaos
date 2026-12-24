import { marked } from "marked";
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { posix } from "node:path";
import { slugger } from "./slug.mjs";
const root = new URL("../../", import.meta.url);
const output = new URL("dist/apps/docs/", root);
const repository = "https://github.com/celljuke/frontend-chaos/blob/main/";
mkdirSync(output, { recursive: true });
const pages = new Map([
  ["README.md", "index.html"],
  ["CONTRIBUTING.md", "contributing.html"],
  ["apps/docs/PLAN.md", "plan.html"],
  ...readdirSync(new URL("docs/", root))
    .filter((name) => name.endsWith(".md"))
    .map((name) => ["docs/" + name, name.replace(/md$/, "html")]),
]);
// Pages link to each other in this folder. Every other repository file opens on GitHub.
const link = (file, href) => {
  if (href.startsWith("#")) return href;
  if (/^[a-z]+:/i.test(href) && !href.startsWith(repository)) return href;
  const [target, hash] = href.replace(repository, "").split("#");
  const path = href.startsWith(repository)
    ? target
    : posix.join(posix.dirname(file), target);
  return (pages.get(path) ?? repository + path) + (hash ? "#" + hash : "");
};
for (const [file, out] of pages) {
  const slug = slugger();
  const html = marked
    .parse(readFileSync(new URL(file, root), "utf8"), { gfm: true })
    .replace(
      /<h([1-6])>(.*?)<\/h\1>/g,
      (_, level, label) =>
        `<h${level} id="${slug(label.replace(/<[^>]+>/g, ""))}">${label}</h${level}>`,
    )
    .replace(/href="([^"]+)"/g, (_, href) => `href="${link(file, href)}"`);
  writeFileSync(
    new URL(out, output),
    `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Frontend Chaos · Documentation</title><style>body{font:17px/1.55 system-ui;max-width:920px;margin:4em auto;padding:0 1em;color:#182638}a{color:#075eb7}img{max-width:100%}pre{background:#101827;color:#d9efff;padding:18px;overflow:auto}td,th{padding:8px;border-bottom:1px solid #ccd}table{display:block;overflow:auto}code{font-size:.9em}h2{margin-top:2em}</style><nav><a href="index.html">Usage</a> · <a href="plan.html">Plan</a></nav>` +
      html,
  );
}
