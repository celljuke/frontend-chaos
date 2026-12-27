// Find what changed and which pages show it. The stop hook runs this too, so
// keep it free of browser imports.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { gitRef } from "../../core/src/git-ref.js";

const git = (...args: string[]) =>
  execFileSync("git", args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "ignore"],
  });
const list = (...args: string[]) =>
  git(...args)
    .split("\0")
    .filter(Boolean);
const attempt = (...args: string[]) => {
  try {
    return git(...args).trim() || undefined;
  } catch {
    return;
  }
};

export type Change = {
  base: string;
  // Content hash per changed file, or "deleted".
  files: Record<string, string>;
};
export function hashFile(file: string) {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return "deleted";
  if (!stat.isFile()) return "special";
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}
export const head = () => attempt("rev-parse", "HEAD");
export function defaultBase() {
  for (const ref of [
    attempt("symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"),
    "origin/main",
    "origin/master",
    "main",
    "master",
  ]) {
    const found = ref && attempt("merge-base", "HEAD", ref);
    if (found) return found;
  }
  return head();
}
export function readChange(ref?: string): Change {
  if (!attempt("rev-parse", "--is-inside-work-tree"))
    throw Error("Not a Git repository. Name the pages to check.");
  if (ref !== undefined && !gitRef.test(ref))
    throw Error("Expected a branch name or commit, got " + ref);
  const base = ref ? attempt("merge-base", "HEAD", ref) : defaultBase();
  if (ref && !base) throw Error("Unknown base " + ref);
  const names = [
    ...(base
      ? list("diff", "--name-only", "--relative", "-z", base, "--")
      : []),
    ...list("ls-files", "--others", "--exclude-standard", "-z"),
  ].filter((f) => !/^(\.frontend-chaos|node_modules)\//.test(f));
  return {
    base: base ?? "",
    files: Object.fromEntries(
      [...new Set(names)].sort().map((f) => [f, hashFile(f)]),
    ),
  };
}

const skipped =
  /^(\.\.\/)|(^|\/)(node_modules|dist|coverage|build|tests?|__tests__|e2e|chaos|\.\w[\w-]*)(\/|$)|\.(test|spec|stories|config|d)\./i;
// Files that render something. Mirrors what a developer would call UI code.
export const isUi = (file: string) =>
  !skipped.test(file) &&
  !/(^|\/)(server|api|backend)(\/|$)/i.test(file) &&
  (/\.(jsx|tsx|vue|svelte|astro|html|css|scss|sass|less)$/i.test(file) ||
    /(^|\/)(components|pages|views|routes|ui|app|hooks|frontend)\/.*\.[jt]s$/i.test(
      file,
    ));
// Files that say something about the project and never reach a page.
export const isInert = (file: string) =>
  /(^|\/)(readme|changelog|contributing|security|code_of_conduct|codeowners|licen[cs]e|notice|authors|agents|claude)(\.(md|txt|rst))?$/i.test(
    file,
  ) ||
  // A page can have the address /test.
  (/(^|\/)(tests?|__tests__|__mocks__|e2e|cypress|\.github|\.vscode|\.husky)\//i.test(
    file,
  ) &&
    !/(^|\/)(app|pages|routes)\//.test(file)) ||
  /\.(test|spec|stories)\.[cm]?[jt]sx?$|(^|\/)\.(gitignore|gitattributes|editorconfig|prettier\w*|eslint\w*)(\.\w+)?$/i.test(
    file,
  );
export const isSource = (file: string) =>
  !skipped.test(file) &&
  /\.([cm]?[jt]sx?|vue|svelte|astro|css|scss|sass|less)$/i.test(file);

type Route = { path: string; dynamic: boolean; page: boolean; dir: string };
function frameworks(app: string) {
  const manifest = posix.join(app, "package.json");
  if (!existsSync(manifest)) return { next: true, pages: true, kit: true };
  let deps: Record<string, unknown> = {};
  try {
    const pkg = JSON.parse(readFileSync(manifest, "utf8"));
    deps = { ...pkg.dependencies, ...pkg.devDependencies };
  } catch {
    /* An unreadable manifest only loses route hints. */
  }
  return {
    next: "next" in deps,
    pages: ["next", "nuxt", "astro", "gatsby"].some((k) => k in deps),
    kit: "@sveltejs/kit" in deps,
  };
}
export function routeOf(
  file: string,
  use: ReturnType<typeof frameworks>,
): Route | undefined {
  let parts: string[], page: boolean;
  const app = file.match(
    /(?:^|\/)app\/(?:(.*)\/)?(page|layout|template|loading|error|not-found|default)\.[jt]sx?$/,
  );
  const kit = file.match(
    /(?:^|\/)src\/routes\/(?:(.*)\/)?\+(page|layout)[.\w]*$/,
  );
  const pages = file.match(/(?:^|\/)pages\/(.+)\.(?:[jt]sx?|vue|astro|mdx?)$/);
  if (use.next && app) {
    parts = (app[1] ?? "").split("/");
    page = app[2] === "page";
  } else if (use.kit && kit) {
    parts = (kit[1] ?? "").split("/");
    page = kit[2] === "page";
  } else if (use.pages && pages) {
    parts = pages[1].split("/");
    if (parts[0] === "api") return;
    page = !/^_/.test(parts.at(-1)!);
    if (!page) parts = [];
    if (parts.at(-1) === "index") parts.pop();
  } else return;
  parts = parts.filter((p) => p && !/^\(.*\)$|^@/.test(p));
  if (parts.some((p) => p.startsWith("_") || p.startsWith("("))) return;
  return {
    path: "/" + parts.join("/"),
    dynamic: parts.some((p) => !/^[\w.~-]+$/.test(p)),
    page,
    dir: posix.dirname(file),
  };
}
// Turn /orders/[id] into a matcher for /orders/42.
export function matchesRoute(pattern: string, path: string) {
  const value = path.split("?")[0].replace(/(.)\/$/, "$1");
  const source = pattern
    .split("/")
    .map((p) =>
      /^\[\[?\.\.\./.test(p)
        ? ".*"
        : /^\w[\w.~-]*$|^$/.test(p)
          ? p.replaceAll(".", "\\.")
          : "[^/]+",
    )
    .join("/");
  return new RegExp("^" + (source || "/") + "$").test(value);
}

// The address that an API file answers, up to its first variable part. One file
// that answers for everything, such as tRPC, says nothing about a single page.
export function endpointOf(file: string) {
  const [, app] =
    file.match(/(?:^|\/)app\/(?:(.*)\/)?route\.[cm]?[jt]s$/) ??
    file.match(/(?:^|\/)src\/routes\/(?:(.*)\/)?\+server\.[jt]s$/) ??
    [];
  const pages = file.match(/(?:^|\/)(?:pages|server)\/(api\/.+)\.[cm]?[jt]s$/);
  const parts = (
    app ??
    pages?.[1]
      .replace(/\.(?:get|post|put|patch|delete)$/, "")
      .replace(/\/index$/, "") ??
    ""
  )
    .split("/")
    .filter((p) => p && !/^\(.*\)$/.test(p));
  if (!parts.length || parts.some((p) => p.includes("..."))) return;
  const at = parts.findIndex((p) => !/^[\w.~-]+$/.test(p));
  const fixed = at < 0 ? parts : parts.slice(0, at);
  if (/^(?:api)?$|trpc|graphql/i.test(fixed.join("/").replace(/^api\//, "")))
    return;
  return { path: "/" + fixed.join("/"), more: at >= 0 };
}
// Whether the source names the address in a string.
export function namesEndpoint(
  source: string,
  { path, more }: { path: string; more: boolean },
) {
  const name = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return RegExp(
    "[\"'`}/\\w]" + name + (more ? "/" : "/?(?:[\"'`?]|\\$\\{)"),
  ).test(source);
}

type Package = { name?: string; dir: string; exports?: unknown };
function readPackages(files: string[]): Package[] {
  return files
    .filter((f) => /(^|\/)package\.json$/.test(f))
    .slice(0, 500)
    .flatMap((f) => {
      const dir = posix.dirname(f);
      try {
        const { name, exports } = JSON.parse(readFileSync(f, "utf8"));
        return [{ name, dir, exports }];
      } catch {
        return [{ dir }];
      }
    })
    .sort((a, b) => b.dir.length - a.dir.length);
}
const within = (dir: string, file: string) =>
  dir === "." || file.startsWith(dir + "/");
// Where another package of the same repository keeps what is imported from it.
function packageFiles(name: string, packages: Package[]) {
  const pkg = packages.find(
    (p) => p.name && (name === p.name || name.startsWith(p.name + "/")),
  );
  if (!pkg) return [];
  const rest = name.slice(pkg.name!.length + 1);
  const targets: string[] = [];
  const collect = (value: unknown, star = "") => {
    if (typeof value === "string") targets.push(value.replaceAll("*", star));
    else if (value && typeof value === "object")
      for (const v of Object.values(value)) collect(v, star);
  };
  const { exports } = pkg;
  if (exports && typeof exports === "object") {
    const wanted = rest ? "./" + rest : ".";
    for (const [key, value] of Object.entries(exports)) {
      const [start, end] = key.split("*");
      if (key === wanted) collect(value);
      else if (
        end !== undefined &&
        wanted.length >= start.length + end.length &&
        wanted.startsWith(start) &&
        wanted.endsWith(end)
      )
        collect(value, wanted.slice(start.length, wanted.length - end.length));
    }
  } else if (!rest) collect(exports);
  return [...targets, ...(rest ? ["src/" + rest, rest] : ["src", "."])].map(
    (f) => posix.join(pkg.dir, f),
  );
}

function importsOf(file: string, known: Set<string>, packages: Package[]) {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size > 400000) return [];
  const text = readFileSync(file, "utf8");
  const found: string[] = [];
  // An alias such as @/ starts at the package that the file belongs to.
  const home = packages.find((p) => within(p.dir, file))?.dir ?? ".";
  const local = (roots: string[]) => [
    ...new Set([...roots.map((r) => posix.join(home, r)), ...roots]),
  ];
  for (const [, spec] of text.matchAll(
    /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*|@(?:import|use|forward)\s+(?:url\()?)["']([^"'\n]{1,300})["']/g,
  )) {
    const name = spec.split("?")[0];
    const roots = name.startsWith(".")
      ? [posix.join(posix.dirname(file), name)]
      : /^(@|~|\$lib|#)\//.test(name)
        ? local([
            ...(name.startsWith("$lib/") ? ["src/lib/" + name.slice(5)] : []),
            ...["src/", "", "app/"].map(
              (r) => r + name.replace(/^[^/]*\//, ""),
            ),
          ])
        : [
            ...packageFiles(name, packages),
            ...(/^[\w-]+\//.test(name) ? local(["src/" + name, name]) : []),
          ];
    search: for (const root of roots)
      for (const base of [root, root.replace(/\.[cm]?jsx?$/, "")])
        for (const end of [
          "",
          ..."tsx ts jsx js mjs vue svelte astro css scss"
            .split(" ")
            .flatMap((e) => ["." + e, "/index." + e]),
        ])
          if (known.has(base + end)) {
            found.push(base + end);
            break search;
          }
  }
  return found;
}
export type PageMap = {
  // Changed files per page, starting with the most affected page.
  pages: { path: string; files: string[] }[];
  // Pages that need a real address, such as /orders/[id].
  dynamic: { path: string; files: string[] }[];
  // Pages that ask an API for data whose code changed.
  related: { path: string; files: string[] }[];
  // Every page with an address of its own.
  routes: string[];
  unmapped: string[];
  // Changed, but not something a page renders.
  ignored: string[];
};
// The app can be a folder of a larger repository, as named in the config file.
export function mapPages(changed: string[], folder = "."): PageMap {
  const app = posix.join(folder.replaceAll("\\", "/"), ".").replace(/\/$/, "");
  const all = [
    ...new Set([
      ...list("ls-files", "-z"),
      ...list("ls-files", "--others", "--exclude-standard", "-z"),
    ]),
  ];
  const packages = readPackages(all);
  // Keep the files of the app itself if a large repository exceeds the limit.
  const files = all
    .filter(isSource)
    .sort((a, b) => Number(within(app, b)) - Number(within(app, a)));
  const known = new Set(files.slice(0, 8000));
  const use = frameworks(app);
  const routeIn = (file: string) => {
    if (!within(app, file)) return;
    const route = routeOf(app === "." ? file : file.slice(app.length + 1), use);
    return route && { ...route, dir: posix.dirname(file) };
  };
  const importers = new Map<string, string[]>();
  for (const f of known)
    for (const target of importsOf(f, known, packages))
      importers.set(target, [...(importers.get(target) ?? []), f]);
  const routes = [...known].flatMap((f) => {
    const route = routeIn(f);
    return route ? [route] : [];
  });
  const real = routes.filter((r) => r.page);
  // A layout has no address of its own. Use the closest page below it.
  const resolve = (route: Route) =>
    route.page
      ? route
      : real
          .filter(
            (r) =>
              r.path === route.path ||
              route.path === "/" ||
              r.path.startsWith(route.path + "/"),
          )
          .sort(
            (a, b) =>
              Number(a.dynamic) - Number(b.dynamic) ||
              a.path.split("/").length - b.path.split("/").length ||
              a.path.length - b.path.length,
          )[0];
  const pages = new Map<string, string[]>(),
    dynamic = new Map<string, string[]>();
  const related = new Map<string, string[]>();
  const unmapped: string[] = [],
    ignored: string[] = [];
  // Follow the imports up to the pages.
  const trace = (start: string[]) => {
    const seen = new Set(start),
      queue = [...start],
      found = new Map<string, Route>();
    for (const next of queue) {
      const own = routeIn(next);
      const route = own && resolve(own);
      if (route) {
        found.set(route.path, route);
        if (own.page) continue;
      }
      for (const parent of importers.get(next) ?? [])
        if (!seen.has(parent)) {
          seen.add(parent);
          queue.push(parent);
        }
    }
    return { found, seen };
  };
  const callers = (endpoint: NonNullable<ReturnType<typeof endpointOf>>) =>
    [...known].filter((f) => {
      const stat = lstatSync(f, { throwIfNoEntry: false });
      return (
        !endpointOf(f) &&
        stat?.isFile() &&
        stat.size <= 400000 &&
        namesEndpoint(readFileSync(f, "utf8"), endpoint)
      );
    });
  for (const file of changed) {
    if (!isSource(file) && !isUi(file)) {
      if (!skipped.test(file)) ignored.push(file);
      continue;
    }
    // Nothing renders a deleted file. Its former importers changed as well.
    if (!known.has(file)) continue;
    const { found, seen } = trace([file]);
    for (const f of [...seen].slice(0, 200)) {
      const endpoint = within(app, f) && endpointOf(f);
      if (!endpoint) continue;
      for (const { path, dynamic } of trace(callers(endpoint)).found.values())
        if (!dynamic && !found.has(path))
          related.set(path, [...new Set([...(related.get(path) ?? []), file])]);
    }
    if (!found.size && isUi(file)) {
      // Colocated files that nothing imports directly still belong to a page.
      const near = real
        .filter((r) => r.dir !== "." && file.startsWith(r.dir + "/"))
        .filter((r) => !/(^|\/)pages$/.test(r.dir))
        .sort((a, b) => b.dir.length - a.dir.length)[0];
      if (near && near.path !== "/") found.set(near.path, near);
    }
    for (const route of found.values()) {
      const target = route.dynamic ? dynamic : pages;
      target.set(route.path, [...(target.get(route.path) ?? []), file]);
    }
    if (!found.size) (isUi(file) ? unmapped : ignored).push(file);
  }
  const sorted = (map: Map<string, string[]>) =>
    [...map]
      .map(([path, files]) => ({ path, files }))
      .sort(
        (a, b) =>
          b.files.length - a.files.length || a.path.localeCompare(b.path),
      );
  return {
    pages: sorted(pages),
    dynamic: sorted(dynamic),
    related: sorted(related).filter((r) => !pages.has(r.path)),
    routes: [
      ...new Set(real.filter((r) => !r.dynamic).map((r) => r.path)),
    ].sort(),
    unmapped,
    ignored,
  };
}
