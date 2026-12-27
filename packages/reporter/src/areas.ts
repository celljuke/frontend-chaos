import type { Browser, Page } from "playwright";
import { observations, remember } from "@frontend-chaos/network";
import {
  arrived,
  fill,
  isWrite,
  open,
  pause,
  repeated,
  submitButton,
  text,
  type Outcome,
  type SimpleForm,
  type Visit,
} from "./interact.js";
import type { ProjectConfig } from "./project.js";

// Scroll every area to both ends. An area that stops early hides its content.
async function stuckArea() {
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
  const areas = [...document.querySelectorAll<HTMLElement>("body *")]
    .filter(
      (e) =>
        /auto|scroll/.test(getComputedStyle(e).overflowY) &&
        e.clientHeight >= 60 &&
        e.scrollHeight > e.clientHeight + 40 &&
        !e.matches("textarea") &&
        e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }),
    )
    .slice(0, 5);
  let checked = 0;
  for (const e of areas) {
    const height = e.scrollHeight,
      view = e.clientHeight,
      start = e.scrollTop;
    const reach = async (top: number) => {
      e.scrollTo({ top, behavior: "instant" });
      await wait(250);
      return e.scrollTop;
    };
    // A reversed list counts from zero to a negative number.
    const low = await reach(-1e7),
      high = await reach(1e7);
    // More content arrived, or the area is gone, so nothing can be said.
    if (!e.isConnected || e.scrollHeight !== height || e.clientHeight !== view)
      continue;
    checked++;
    const hidden = Math.round(height - view - (high - low));
    if (hidden > 40) return { checked, hidden };
    await reach(start);
  }
  return { checked, hidden: 0 };
}
export const checkScroll = (
  browser: Browser,
  project: ProjectConfig,
  visit: Visit,
) =>
  repeated(async (): Promise<Outcome | undefined> => {
    const page = await open(browser, project, visit);
    if (!page) return;
    try {
      const { checked, hidden } = await page.evaluate(stuckArea);
      if (hidden)
        return {
          status: "broke",
          reason:
            "An area cannot be scrolled to its end. " +
            hidden +
            "px of it stay hidden",
          next: "Let the area scroll all the way, also after its content changes.",
        };
      return checked ? { status: "passed" } : undefined;
    } catch {
      return;
    } finally {
      await page.close().catch(() => {});
    }
  });

// Visible fields that a person can move between, outside of dialogs.
const fields =
  'select:visible,textarea:visible,input:visible:not([type="hidden"],[type="submit"],[type="button"],[type="reset"],[type="image"],[type="file"],[type="range"],[type="color"],[type="checkbox"],[type="radio"])';
// Fill a field, go to the next one and see whether the focus stays there.
export const checkFocus = (
  browser: Browser,
  project: ProjectConfig,
  visit: Visit,
) =>
  repeated(async (): Promise<Outcome | undefined> => {
    const page = await open(browser, project, visit);
    if (!page) return;
    try {
      page.setDefaultTimeout(1500);
      const all = page.locator(fields);
      const count = Math.min(await all.count(), 6);
      let checked = 0;
      for (let i = 0; count > 1 && i < count; i++) {
        const from = all.nth(i),
          to = all.nth((i + 1) % count);
        if (!(await from.isEditable()) || !(await to.isEditable())) continue;
        const kind = await from.evaluate((e) =>
          e instanceof HTMLSelectElement
            ? ([...e.options].find((o) => o.value && !o.disabled)?.value ?? "")
            : null,
        );
        await from.focus();
        if (kind) await from.selectOption(kind);
        else if (kind === null) {
          // Only a value that the browser accepts. A page may keep the focus
          // in a field to have a wrong value corrected.
          if (!/^(?:text|search|textarea|)$/.test(await typeOf(from))) continue;
          if (!(await from.inputValue())) await from.fill("Test entry");
        }
        if (!(await from.evaluate(isValid))) continue;
        await to.click();
        if (!(await to.evaluate((e) => e.getRootNode() === document))) continue;
        await pause(250);
        if (!(await from.evaluate(isValid))) continue;
        checked++;
        if (await from.evaluate((e) => e === document.activeElement))
          return {
            status: "broke",
            reason:
              "A field takes the focus back, so the next field cannot be used",
            next: "Do not focus a field again after the user has left it.",
          };
      }
      return checked ? { status: "passed" } : undefined;
    } catch {
      return;
    } finally {
      await page.close().catch(() => {});
    }
  });
const typeOf = (field: ReturnType<Page["locator"]>) =>
  field.evaluate((e) => (e as HTMLInputElement).type);
const isValid = (e: Element) =>
  (e as HTMLInputElement).validity.valid &&
  e.getAttribute("aria-invalid") !== "true";

// Save a form with a made-up success. An entry that shows up only after the
// page is loaded again looks lost to the user.
export const checkAdded = (
  browser: Browser,
  project: ProjectConfig,
  visit: Visit,
  form: SimpleForm,
) =>
  repeated(async (): Promise<Outcome | undefined> => {
    const origin = new URL(project.origin).origin;
    let memory: ReturnType<typeof remember> | undefined;
    let live = false;
    const page = await open(browser, project, visit, false, (p) => {
      memory = remember(p, origin);
      p.on("request", (r) => {
        if (r.resourceType() === "eventsource") live = true;
      });
    });
    if (!page || !memory) return;
    const saves = memory;
    const state = { writes: [] as string[], left: false };
    let reloading = false;
    try {
      await page.route("**/*", async (route) => {
        const r = route.request();
        if (r.isNavigationRequest() && !reloading) {
          state.left = true;
          return route.abort();
        }
        if (isWrite(r, project)) {
          const reply = await saves.answer(r);
          if (r.method() === "POST")
            state.writes.push(new URL(r.url()).pathname);
          return reply ? route.fulfill(reply) : route.abort();
        }
        if (!(await saves.read(route))) return route.fallback();
      });
      const values = form.fields
        .filter((f) => f.kind === "text" && f.value !== "Test-pass-123")
        .map((f) => f.value)
        .filter((v) => /[a-z]{4}/i.test(v));
      const shows = async () => {
        const { lines } = await text(page, visit);
        return values.some((v) => lines.some((l) => l.includes(v)));
      };
      if (!values.length || (await shows())) return;
      const start = page.url();
      await fill(page, form);
      await submitButton(page, form).click({ timeout: 2000 });
      if (!(await arrived(state))) return;
      if (!saves.hasList(state.writes[0])) return;
      for (let i = 0; i < 12; i++) {
        await pause(250);
        if (state.left || page.url() !== start) return;
        if (await shows()) return { status: "passed" };
      }
      // The app may expect the server to announce the new entry.
      if (
        live ||
        observations
          .get(page)
          ?.summary()
          .blocked?.some((b) => /socket|eventsource/.test(b.type))
      )
        return;
      reloading = true;
      await page.reload({ waitUntil: "load" });
      await page
        .waitForLoadState("networkidle", { timeout: 3000 })
        .catch(() => {});
      await pause(300);
      return (await shows())
        ? {
            status: "broke",
            reason:
              "A new entry was saved, but the page shows it only after a reload",
            next: "Add the entry to the list, or load the list again after the save.",
          }
        : undefined;
    } catch {
      return;
    } finally {
      saves.stop();
      await page.close().catch(() => {});
    }
  });
