import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { checkPath } from "./setup-files.js";

function describe(dir: string) {
  const file = join(dir, "package.json");
  checkPath(file);
  const pkg = JSON.parse(readFileSync(file, "utf8"));
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const frameworks = [
    ["next", "Next.js"],
    ["nuxt", "Nuxt"],
    ["@sveltejs/kit", "SvelteKit"],
    ["@angular/core", "Angular"],
    ["vue", "Vue"],
    ["react", "React"],
    ["svelte", "Svelte"],
    ["vite", "Vite"],
  ];
  const framework = frameworks.find(([id]) => deps[id])?.[1] ?? "Web app";
  const dev = String(pkg.scripts?.dev ?? "");
  const defaultPort = deps["@angular/core"]
    ? 4200
    : deps.next || deps.nuxt
      ? 3000
      : deps.vite || deps["@sveltejs/kit"]
        ? 5173
        : 3000;
  const port = Number(
    dev.match(/(?:^|\s)(?:--port|-p)(?:=|\s+)(\d+)\b/)?.[1] ?? defaultPort,
  );
  const scheme = /(?:^|\s)--(?:experimental-)?https(?:\s|$)/.test(dev)
    ? "https"
    : "http";
  return { dir, framework, port, scheme };
}
export function discover(requested?: string) {
  if (requested) {
    if (
      !/^(?:apps|packages)\/[\w@.-]+$/.test(requested) ||
      requested.endsWith("/..") ||
      requested.endsWith("/.")
    )
      throw Error("Use --app=apps/web or --app=packages/site");
    if (!existsSync(join(requested, "package.json")))
      throw Error(
        "Could not find " +
          requested +
          "/package.json. Run init from the workspace root or omit --app inside the app directory.",
      );
    return describe(requested);
  }
  const root = describe(".");
  const candidates = [];
  for (const parent of ["apps", "packages"]) {
    if (!existsSync(parent)) continue;
    checkPath(parent);
    for (const child of readdirSync(parent, { withFileTypes: true })) {
      if (!child.isDirectory() || child.name.startsWith(".")) continue;
      const dir = parent + "/" + child.name;
      if (!existsSync(join(dir, "package.json"))) continue;
      const app = describe(dir);
      if (app.framework !== "Web app") candidates.push(app);
    }
  }
  const preferred = candidates.find((c) => c.dir === "apps/web");
  if (preferred) return preferred;
  if (root.framework !== "Web app") return root;
  const apps = candidates.filter((c) => c.dir.startsWith("apps/"));
  const choices = apps.length ? apps : candidates;
  if (choices.length > 1)
    throw Error(
      "Select an app with --app= from " + choices.map((c) => c.dir).join(", "),
    );
  return choices[0] ?? root;
}
