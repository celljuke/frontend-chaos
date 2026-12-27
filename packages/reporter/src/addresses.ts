// Find a real address for a page such as /orders/[id] by reading the links of
// other pages. Nothing is clicked and nothing is guessed.
import type { Browser, Page } from "playwright";
import { matchesRoute } from "./change.js";
import { open } from "./interact.js";
import { navigationHint, type ProjectConfig } from "./project.js";

// Opening one of these can use up a link or change something.
const never =
  /(?:^|[/_.[-])(?:token|invite|invitation|reset|verify|confirm|unsubscribe|log-?out|sign-?out|callback|delete|remove|cancel)(?:$|[\]/_.-])/i;
const signIn = /\/(?:sign-?in|log-?in)(?:\/|$)/i;
const maxPages = 6;
// Pages above the wanted one come first, because lists link to their items.
export function whereToLook(
  wanted: string[],
  routes: string[],
  first: string[],
) {
  const above = (page: string) =>
    Math.max(
      0,
      ...wanted.map((w) =>
        page !== "/" && w.startsWith(page + "/") ? page.length : 0,
      ),
    );
  return [...new Set([...first, ...routes])]
    .filter((p) => !never.test(p))
    .sort((a, b) => above(b.split("?")[0]) - above(a.split("?")[0]));
}
// These are pages of their own, even if the app has no file for them.
const special = /\/(?:new|create|add|edit|import|export|search|settings)$/i;
export function pickAddresses(
  pattern: string,
  links: string[],
  routes: string[],
) {
  return [...new Set(links)]
    .filter(
      (l) =>
        matchesRoute(pattern, l) &&
        !routes.includes(l) &&
        !never.test(l) &&
        (!special.test(l) || special.test(pattern)),
    )
    .slice(0, 3);
}
export async function findAddresses(
  browser: Browser,
  project: ProjectConfig,
  {
    wanted,
    routes,
    first,
    timeoutMs,
  }: {
    wanted: string[];
    routes: string[];
    first: string[];
    timeoutMs: number;
  },
) {
  const found = new Map<string, string>(),
    looked: string[] = [];
  let signedOut: string | undefined;
  const left = () => wanted.filter((w) => !found.has(w) && !never.test(w));
  const queue = whereToLook(wanted, routes, first);
  const origin = new URL(project.origin).origin;
  while (queue.length && looked.length < maxPages && left().length) {
    const path = queue.shift()!;
    looked.push(path);
    let opened: Page | undefined;
    const page = await open(
      browser,
      project,
      { path, timeoutMs },
      false,
      (p) => void (opened = p),
    );
    // The page may send the user to its sign-in, in the browser or before.
    const hint = opened && navigationHint(opened);
    if (hint && /sign-in/.test(hint)) signedOut = hint;
    if (!page) continue;
    const at = new URL(page.url()).pathname;
    if (signIn.test(at) && !signIn.test(path))
      signedOut = path + " led to " + at + ".";
    try {
      const links = await page.evaluate(
        (own) =>
          [...document.querySelectorAll<HTMLAnchorElement>("a[href]")]
            .filter((a) => a.origin === own)
            .slice(0, 2000)
            .map((a) => a.pathname.replace(/(.)\/$/, "$1")),
        origin,
      );
      for (const pattern of left()) {
        // A link can be dead, so open it before it is chosen.
        let address: string | undefined;
        for (const path of pickAddresses(pattern, links, routes)) {
          const there = await open(browser, project, { path, timeoutMs });
          await there?.close().catch(() => {});
          if (!there) continue;
          address = path;
          break;
        }
        if (!address) continue;
        found.set(pattern, address);
        // An item can link to the pages below it.
        if (wanted.some((w) => w.startsWith(pattern + "/")))
          queue.unshift(address);
      }
    } catch {
      /* The next page may have a link. */
    } finally {
      await page.close().catch(() => {});
    }
  }
  return { found, looked, signedOut };
}
