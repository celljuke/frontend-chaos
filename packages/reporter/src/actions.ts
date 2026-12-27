import type { Browser, Page, Request } from "playwright";
import { isRead } from "@frontend-chaos/network";
import { beforeSave, type SaveProblem } from "@frontend-chaos/playwright";
import { isEmptyState } from "@frontend-chaos/ui";
import { digest } from "./index.js";
import {
  arrived,
  busy,
  formsOn,
  isWrite,
  judgeSave,
  nothingAlone,
  open,
  openers,
  pause,
  repeated,
  saveReasons,
  text,
  unclearReason,
  unsure,
  type Alone,
  type Control,
  type Outcome,
  type SimpleForm,
  type Visit,
} from "./interact.js";
import { createLocalPage, type ProjectConfig } from "./project.js";

export type Action = Control & { id: string };
export async function findActions(
  browser: Browser,
  project: ProjectConfig,
  visit: Visit,
): Promise<Action[]> {
  const page =
    (await open(browser, project, visit, true)) ??
    (await open(browser, project, visit, true));
  if (!page) throw Error("The page did not open again");
  try {
    const found: Action[] = [];
    for (const control of await page.evaluate(openers, "actions" as const)) {
      // A list has the same button in every row. One of them is enough.
      const id = digest([control.name, control.label ?? ""]).slice(0, 8);
      if (!found.some((f) => f.id === id))
        found.push({
          selector: control.selector,
          name: control.name,
          label: control.label,
          id,
        });
    }
    return found;
  } catch {
    return [];
  } finally {
    await page.close().catch(() => {});
  }
}
const reasons: Partial<Record<SaveProblem, string>> = {
  "false-success": saveReasons["false-success"],
  "still-loading": saveReasons["still-loading"],
  "no-error": "The request failed and the page showed no error message",
};
// Press a button that changes something and refuse its request, so nothing
// reaches the server. Some buttons open a form instead.
export async function checkAction(
  browser: Browser,
  project: ProjectConfig,
  visit: Visit,
  action: Action,
  fixes: Record<SaveProblem, string>,
  // Also press twice. Only wanted when the code behind the button changed.
  again = false,
  // What the page does without any click, such as an automatic save.
  alone: Alone = nothingAlone(),
): Promise<{
  outcome?: Outcome;
  forms?: SimpleForm[];
  request?: string;
  double?: Outcome;
}> {
  let forms: SimpleForm[] | undefined;
  let request: string | undefined;
  const sentTwice = async () => {
    const page = await open(browser, project, visit);
    if (!page) return;
    let sent = 0,
      armed = false;
    try {
      page.on(
        "dialog",
        (d) =>
          void (d.type() === "confirm" ? d.accept() : d.dismiss()).catch(
            () => {},
          ),
      );
      await page.route("**/*", async (route) => {
        const r = route.request();
        if (r.isNavigationRequest()) return route.abort();
        if (!isWrite(r, project))
          return armed && unsafeRead.test(new URL(r.url()).pathname)
            ? route.abort()
            : route.fallback();
        if (armed && r.method() + " " + new URL(r.url()).pathname === request)
          sent++;
        // Keep it open, as a slow server would.
        await pause(900);
        await route
          .fulfill({ status: 500, json: { error: "Temporary test outage" } })
          .catch(() => {});
      });
      await pause(300);
      armed = true;
      await page.locator(action.selector).dblclick({ timeout: 2000 });
      for (let i = 0; i < 8 && !sent; i++) await pause(100);
      if (!sent) {
        const confirm = await page.evaluate(confirmButton);
        if (!confirm) return;
        await page.locator(confirm).dblclick({ timeout: 2000 });
      }
      await pause(700);
      return sent;
    } catch {
      return;
    } finally {
      await page.close().catch(() => {});
    }
  };
  let failed = false;
  const press = async (): Promise<Outcome | undefined> => {
    failed = false;
    const page = await open(browser, project, visit);
    if (!page) {
      failed = true;
      return;
    }
    const state = { writes: [] as { at: number }[], left: false };
    const dialogs: string[] = [];
    let armed = false;
    try {
      page.on("dialog", (d) => {
        if (d.type() === "alert") dialogs.push(d.message());
        // The question "Are you sure?" is part of the action.
        void (d.type() === "confirm" ? d.accept() : d.dismiss()).catch(
          () => {},
        );
      });
      const usual = new Set<string>();
      // A request belongs to the button only if it follows the click closely.
      let late = false;
      const key = (r: Request) => r.method() + " " + new URL(r.url()).pathname;
      await page.route("**/*", async (route) => {
        const r = route.request();
        if (r.isNavigationRequest()) {
          state.left = true;
          return route.abort();
        }
        if (!isWrite(r, project))
          // A read whose address says that it changes data is not sent.
          return armed && unsafeRead.test(new URL(r.url()).pathname)
            ? route.abort()
            : route.fallback();
        // What the page sends by itself does not belong to the button.
        if (!armed) usual.add(key(r));
        else if (!late && !usual.has(key(r)) && !alone.writes.has(key(r))) {
          request ??= key(r);
          state.writes.push({ at: Date.now() });
        }
        await pause(100);
        await route
          .fulfill({ status: 500, json: { error: "Temporary test outage" } })
          .catch(() => {});
      });
      await pause(300);
      const before = await beforeSave(page, []);
      const known = await page.evaluateHandle(shownForms);
      armed = true;
      await page.locator(action.selector).click({ timeout: 2000 });
      if (!(await arrived(state, 8)) && !state.left) {
        late = true;
        // A dialog can take a while to open when much runs at once.
        let added = await page.evaluate(newForms, known);
        for (let i = 0; i < 10 && !added.length && !state.left; i++) {
          if (await page.evaluate(confirmButton)) break;
          await pause(200);
          added = await page.evaluate(newForms, known);
        }
        if (added.length) {
          forms = (await formsOn(page)).filter((f) => added.includes(f.index));
          return;
        }
        // An app can ask for confirmation in its own dialog.
        const confirm = await page.evaluate(confirmButton);
        if (!confirm) return;
        late = false;
        await page.locator(confirm).click({ timeout: 2000 });
        if (!(await arrived(state, 10))) return;
      }
      if (state.left) return;
      let problems: SaveProblem[];
      try {
        problems = await judgeSave(
          page,
          {
            failedSave: "action",
            success: "frontend-chaos-none",
            error: visit.errorMarker,
          },
          {
            before,
            earlySuccess: false,
            dialogs,
            timeout: Math.min(visit.timeoutMs, 4000),
            sent: () => state.writes.length,
            lastSent: () => state.writes.at(-1)!.at,
          },
          alone.lines,
        );
      } catch (error) {
        return unsure(unclearReason(error));
      }
      const found = problems.filter((p) => reasons[p]);
      if (!found.length) return { status: "passed" };
      const now = (await text(page, visit)).lines;
      const gone =
        found.includes("no-error") &&
        before.lines.some((line) => !now.includes(line));
      return {
        status: "broke",
        reason: gone
          ? "The request failed, but the page changed as if it had worked and showed no error message"
          : found.map((p) => reasons[p]).join(". "),
        next: gone
          ? "Bring back what the button changed and show a message."
          : found.map((p) => fixes[p]).join(" "),
      };
    } catch {
      failed = true;
      return;
    } finally {
      await page.close().catch(() => {});
    }
  };
  const outcome = await repeated(async () => {
    const found = await press();
    if (!failed) return found;
    const again = await press();
    return failed ? unsure("The button could not be tried") : again;
  });
  const count = again && outcome && request ? await sentTwice() : undefined;
  return {
    outcome,
    forms,
    request,
    double: !count
      ? undefined
      : count === 1
        ? { status: "passed" }
        : {
            status: "broke",
            reason: "A double click sent " + count + " requests",
            next: "Ignore more clicks until the first request has finished.",
          },
  };
}
const unsafeRead =
  /(?:^|[/_.-])(?:delete|remove|destroy|cancel|archive|publish|approve|reject|logout|signout|unsubscribe)(?:$|[/_.-])/i;
const shownForms = () =>
  [...document.forms].filter((f) => f.getClientRects().length > 0);
const newForms = (known: HTMLFormElement[]) =>
  [...document.querySelectorAll("form")].flatMap((f, i) =>
    f.getClientRects().length > 0 && !known.includes(f) ? [i] : [],
  );
function confirmButton() {
  const dialog = [
    ...document.querySelectorAll(
      'dialog[open],[role="dialog"],[role="alertdialog"]',
    ),
  ]
    .filter((e) => e.getClientRects().length > 0)
    .at(-1);
  const buttons = [
    ...(dialog?.querySelectorAll<HTMLButtonElement>("button") ?? []),
  ].filter(
    (b) =>
      !b.disabled &&
      b.getClientRects().length > 0 &&
      /^(?:yes|ok|confirm|continue|delete|remove|archive|publish|approve|reject|cancel \w+)\b/i.test(
        b.innerText.trim(),
      ),
  );
  if (buttons.length !== 1) return;
  const parts: string[] = [];
  for (
    let e: Element | null = buttons[0];
    e && e !== document.body;
    e = e.parentElement
  )
    parts.unshift(
      ":nth-child(" + ([...e.parentElement!.children].indexOf(e) + 1) + ")",
    );
  return ["body", ...parts].join(" > ");
}

// Hold the data and look for text that says there is none. Undefined means
// that the page asks for no data or did not load.
export const checkEmptyFlash = (
  browser: Browser,
  project: ProjectConfig,
  visit: Visit,
) =>
  repeated(async (): Promise<Outcome | undefined> => {
    const page: Page = await createLocalPage(browser, project);
    let release = () => {};
    const held = new Promise<void>((done) => (release = done));
    let asked = 0;
    try {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.route("**/*", async (route) => {
        const r = route.request();
        if (
          ["fetch", "xhr"].includes(r.resourceType()) &&
          isRead(r, project.postReads)
        ) {
          asked ||= Date.now();
          await held;
        }
        await route.fallback().catch(() => {});
      });
      await page.goto(new URL(visit.path, project.origin).href, {
        waitUntil: "domcontentloaded",
        timeout: Math.max(15000, visit.timeoutMs),
      });
      for (let i = 0; !asked && i < 30; i++) await pause(100);
      if (!asked) return;
      // Many checks run at once, so a page can need seconds to show itself. Look
      // until the same claim is there twice, or until it says that it is loading.
      const seen = new Set<string>();
      let claims: string[] = [],
        earlier: string[] = [],
        waiting = 0;
      // A page may need a moment before it shows that it is loading.
      await pause(700);
      for (let i = 0; i < 8 && !claims.length && waiting < 3; i++) {
        if (i) await pause(500);
        const { lines, busy: loading } = await text(page, visit);
        for (const line of lines) seen.add(line);
        const tells =
          loading || lines.some((l) => /^(?:loading|please wait)\b/i.test(l));
        waiting = tells ? waiting + 1 : 0;
        const now = tells
          ? []
          : lines.filter((l) => l.length <= 80 && isEmptyState(l));
        claims = now.filter((l) => earlier.includes(l));
        earlier = now;
      }
      release();
      if (!claims.length)
        return waiting || seen.size
          ? { status: "passed" }
          : unsure(
              "The page showed no text while its data was held back, so it is not clear what it says while loading",
            );
      await page
        .waitForLoadState("networkidle", { timeout: visit.timeoutMs })
        .catch(() => {});
      await page
        .locator(visit.loading ?? busy)
        .filter({ visible: true })
        .first()
        .waitFor({ state: "hidden", timeout: 3000 })
        .catch(() => {});
      // The claim is true if it stays once the data is there.
      let gone = false;
      for (let i = 0; i < 12 && !gone; i++) {
        await pause(300);
        const { lines } = await text(page, visit);
        gone = claims.some((l) => !lines.includes(l));
      }
      return gone
        ? {
            status: "broke",
            reason:
              "The page said that there is nothing to show while the data was still loading",
            next: "Show a loading state until the answer arrives.",
          }
        : { status: "passed" };
    } catch {
      return;
    } finally {
      release();
      await page.close().catch(() => {});
    }
  });
