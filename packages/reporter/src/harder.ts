import type { Browser, Page, Request, Route } from "playwright";
import { isRead } from "@frontend-chaos/network";
import {
  open,
  pause,
  repeated,
  text,
  unsure,
  type ClickRead,
  type Outcome,
  type Visit,
} from "./interact.js";
import type { ProjectConfig } from "./project.js";
import { matchRead } from "./recovery.js";

export type SearchField = { selector: string; name: string };
function searchFields(): SearchField[] {
  const names = (window as unknown as Record<symbol, (e: Element) => string>)[
    Symbol.for("frontend-chaos.control-name")
  ];
  const all = [...document.querySelectorAll<HTMLInputElement>("input")];
  return all
    .map((e, index) => ({ e, index }))
    .filter(
      ({ e }) =>
        !e.disabled &&
        !e.readOnly &&
        /^(?:search|text)$/.test(e.type) &&
        e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
        (e.type === "search" ||
          /^(?:searchbox|combobox)$/.test(e.getAttribute("role") ?? "") ||
          /\b(?:search|filter|find|query)\b/i.test(
            [
              e.name.replace(/[-_]/g, " "),
              e.placeholder,
              e.getAttribute("aria-label"),
              e.labels?.[0]?.textContent,
            ].join(" "),
          )),
    )
    .slice(0, 2)
    .map(({ e, index }) => ({
      selector: "input >> nth=" + index,
      name: names?.(e) ?? "Search",
    }));
}
export async function findSearch(
  browser: Browser,
  project: ProjectConfig,
  visit: Visit,
) {
  const page = await open(browser, project, visit, true);
  if (!page) return [];
  try {
    return await page.evaluate(searchFields);
  } catch {
    return [];
  } finally {
    await page.close().catch(() => {});
  }
}
const decoded = (value: string) => {
  try {
    return decodeURIComponent(value.replace(/\+/g, " "));
  } catch {
    return value;
  }
};
const asksFor = (r: Request, query: string) =>
  (r.method() === "GET"
    ? decoded(new URL(r.url()).search + new URL(r.url()).pathname)
    : (r.postData() ?? "")
  ).includes(query);
// Words from the page find something more often than made-up ones do.
function searchWords(page: Page) {
  return page.evaluate(() => {
    const scope = document.querySelector("main") ?? document.body;
    const words = scope.innerText.match(/\p{L}{3,12}/gu) ?? [];
    const unique = [...new Set(words)];
    return [unique.at(-1), unique[Math.floor(unique.length / 2)], "an", "te"]
      .filter((w): w is string => !!w)
      .filter((w, i, all) => all.indexOf(w) === i);
  });
}
// Hold the answer to an old search until the new one is on screen.
export async function checkSearch(
  browser: Browser,
  project: ProjectConfig,
  visit: Visit,
  field: SearchField,
): Promise<Outcome | undefined> {
  const useful = (r: Request) =>
    ["fetch", "xhr"].includes(r.resourceType()) && isRead(r, project.postReads);
  const path = (page: Page) => new URL(page.url()).pathname;
  // Type like a user. Some fields wait for Enter.
  async function ask(page: Page, query: string, seen: () => boolean) {
    const input = page.locator(field.selector);
    await input.fill(query, { timeout: 2000 });
    for (let i = 0; i < 12 && !seen(); i++) await pause(100);
    if (seen()) return true;
    await input.press("Enter", { timeout: 2000 });
    for (let i = 0; i < 10 && !seen(); i++) await pause(100);
    return seen();
  }
  // Learn what each search shows on its own.
  const learn = async () => {
    const page = await open(browser, project, visit);
    if (!page) return;
    try {
      const start = path(page);
      const shown: { query: string; lines: string[] }[] = [];
      let asked: Request[] = [],
        waiting = new Set<Request>();
      page.on("request", (r) => {
        if (!useful(r)) return;
        asked.push(r);
        waiting.add(r);
      });
      page.on("requestfinished", (r) => waiting.delete(r));
      page.on("requestfailed", (r) => waiting.delete(r));
      for (const query of await searchWords(page)) {
        asked = [];
        waiting = new Set();
        if (
          !(await ask(page, query, () => asked.some((r) => asksFor(r, query))))
        )
          return;
        for (let i = 0; i < 50 && waiting.size; i++) await pause(100);
        await pause(300);
        if (path(page) !== start) return;
        shown.push({ query, lines: (await text(page, visit)).lines });
      }
      // The old result must have a line that the new one does not have.
      for (const old of shown)
        for (const now of shown) {
          const line = old.lines.find((l) => !now.lines.includes(l));
          if (old !== now && line) return { old, now };
        }
      return { same: true as const };
    } catch {
      return;
    } finally {
      await page.close().catch(() => {});
    }
  };
  const pair = await learn();
  if (!pair) return;
  if ("same" in pair)
    return unsure(
      "Every search showed the same result, so an old answer could not be told from a new one",
    );
  const { old, now } = pair;
  const race = async (): Promise<Outcome | undefined> => {
    const page = await open(browser, project, visit);
    if (!page) return;
    let held: Route | undefined,
      answered = false,
      cancelled = false;
    try {
      await page.route("**/*", (route) => {
        const r = route.request();
        if (!held && useful(r) && asksFor(r, old.query)) {
          held = route;
          return;
        }
        return route.fallback();
      });
      page.on("requestfailed", (r) => {
        if (r === held?.request()) cancelled = true;
      });
      page.on("requestfinished", (r) => {
        if (useful(r) && asksFor(r, now.query)) answered = true;
      });
      if (!(await ask(page, old.query, () => !!held))) return;
      await page.locator(field.selector).fill(now.query, { timeout: 2000 });
      for (let i = 0; i < 12 && !answered; i++) await pause(100);
      // A page may refuse a second search until the first has an answer.
      if (!answered)
        await page
          .locator(field.selector)
          .press("Enter")
          .catch(() => {});
      for (let i = 0; i < 30 && !answered; i++) await pause(100);
      if (!answered)
        return unsure("The page did not send a second search during the first");
      await pause(300);
      const before = (await text(page, visit)).lines;
      if (cancelled) return { status: "passed" };
      await held!.fallback().catch(() => {});
      await pause(1000);
      const after = (await text(page, visit)).lines;
      const stale = old.lines.filter((l) => !now.lines.includes(l));
      const replaced =
        after.some((l) => stale.includes(l) && !before.includes(l)) &&
        !now.lines.every((l) => after.includes(l));
      return replaced
        ? {
            status: "broke",
            reason: "A slow answer to an old search replaced the newer result",
            next: "Ignore an answer when a newer search has started, or cancel the old request.",
          }
        : { status: "passed" };
    } catch {
      return;
    } finally {
      await page.close().catch(() => {});
    }
  };
  return repeated(race);
}

// Lose the connection, use the page, and see if it works again afterwards.
export async function checkOffline(
  browser: Browser,
  project: ProjectConfig,
  visit: Visit,
  click: ClickRead,
): Promise<Outcome | undefined> {
  const origin = new URL(project.origin).origin;
  const input = { path: visit.path, ...click.read.input };
  const matches = (r: Request) =>
    !!matchRead(
      new URL(r.url()),
      origin,
      input,
      r.method() === "POST" ? r.postData() : undefined,
    );
  return repeated(async () => {
    const page = await open(browser, project, visit);
    if (!page) return;
    let offline = false,
      lost = 0,
      arrived = 0;
    try {
      await page.route("**/*", (route) => {
        if (!offline) return route.fallback();
        if (matches(route.request())) lost++;
        return route.abort("internetdisconnected");
      });
      page.on("requestfinished", (r) => {
        if (!offline && matches(r)) arrived++;
      });
      const start = new URL(page.url()).pathname;
      offline = true;
      await page.context().setOffline(true);
      await page.locator(click.selector).click({ timeout: 2000 });
      for (let i = 0; i < 20 && !lost; i++) await pause(100);
      // An app may know that it is offline and send nothing.
      await pause(lost ? 1000 : 300);
      const retry = page
        .getByRole("button", {
          name: /^(?:please )?try again\b|^(?:retry|reload|refresh)\b/i,
        })
        .filter({ visible: true });
      offline = false;
      arrived = 0;
      await page.context().setOffline(false);
      // Some apps load the data by themselves once they are online.
      for (let i = 0; i < 15 && !arrived; i++) await pause(100);
      if (arrived) return { status: "passed" };
      const again = async (target: ReturnType<Page["locator"]>) => {
        if (!(await target.count())) return;
        await target
          .first()
          .click({ timeout: 1500 })
          .catch(() => {});
        for (let i = 0; i < 15 && !arrived; i++) await pause(100);
      };
      await again(retry);
      if (!arrived) await again(page.locator(click.selector));
      if (!arrived) {
        // A second press may close what the first one opened.
        await again(page.locator(click.selector));
      }
      if (arrived) return { status: "passed" };
      if (new URL(page.url()).pathname !== start) return;
      return {
        status: "broke",
        reason:
          "After the connection came back, the page could not load the data again without a reload",
        next: "Offer a way to try again, and enable the control after a failed request.",
      };
    } catch {
      return;
    } finally {
      await page.close().catch(() => {});
    }
  });
}
