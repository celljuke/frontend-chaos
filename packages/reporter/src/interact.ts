import type { Browser, Page, Request, Route } from "playwright";
import type { ScanInput } from "@frontend-chaos/core";
import {
  cleanText,
  impactOf,
  isLiveSignIn,
  isRead,
  observations,
} from "@frontend-chaos/network";
import {
  beforeSave,
  judgeFailedSave,
  measureControls,
  type SaveProblem,
} from "@frontend-chaos/playwright";
import { errorLines, isEmptyState } from "@frontend-chaos/ui";
import { describe, type Read } from "./discover.js";
import { digest } from "./index.js";
import { isAnnounced } from "./announced.js";
import { createLocalPage, type ProjectConfig } from "./project.js";
import {
  addCounts,
  countLines,
  fellToZero,
  noticeLines,
  pageText,
  same,
  watchRead,
  type FailureUi,
  type LineCounts,
  type PageText,
} from "./recovery.js";

export type Visit = {
  path: string;
  ready?: string;
  loading?: string;
  errorMarker?: string;
  timeoutMs: number;
  // Pressed after the page has loaded, for a form that a button opens.
  opener?: string;
};
export const busy = '[aria-busy="true"],[role="progressbar"]';
export const pause = (ms: number) =>
  new Promise((done) => setTimeout(done, ms));
// Open the page and wait until it has its data. Undefined means it did not load.
export async function open(
  browser: Browser,
  project: ProjectConfig,
  visit: Visit,
  // Prepare the names that are safe to print.
  named = false,
  prepare?: (page: Page) => void,
) {
  const page = await createLocalPage(browser, project);
  try {
    prepare?.(page);
    page.setDefaultTimeout(visit.timeoutMs);
    await page.setViewportSize({ width: 1280, height: 800 });
    const response = await page.goto(new URL(visit.path, project.origin).href, {
      waitUntil: "load",
      timeout: Math.max(15000, visit.timeoutMs),
    });
    if (!response?.ok()) throw Error("not loaded");
    if (visit.ready)
      await page
        .locator(visit.ready)
        .filter({ visible: true })
        .first()
        .waitFor();
    await page
      .waitForLoadState("networkidle", { timeout: 3000 })
      .catch(() => {});
    await page
      .locator(visit.loading ?? busy)
      .filter({ visible: true })
      .first()
      .waitFor({ state: "hidden", timeout: 3000 })
      .catch(() => {});
    if (visit.opener) {
      const forms = () =>
        [...document.forms].filter((f) => f.getClientRects().length > 0).length;
      const before = await page.evaluate(forms);
      await page.locator(visit.opener).click({ timeout: 2000 });
      // It can take a while to open when much runs at once.
      for (let i = 0; i < 15 && (await page.evaluate(forms)) <= before; i++)
        await pause(200);
      await pause(400);
    }
    if (named) await page.evaluate(measureControls);
    return page;
  } catch {
    await page.close().catch(() => {});
  }
}
export const text = (page: Page, visit: Visit) =>
  page.evaluate(pageText, visit.loading ?? busy);

export type Control = { selector: string; name: string; label?: string };
// Controls whose role or name says that they show more, or those that say they
// change something. Links are left out because they lead to another page.
export function openers(kind: "reads" | "actions" | void): Control[] {
  const names = (window as unknown as Record<symbol, (e: Element) => string>)[
    Symbol.for("frontend-chaos.control-name")
  ];
  const more =
    /^(?:load|show|view|see|fetch) (?:more|all|older|newer|earlier|next|previous|details?|comments?|replies|history)\b|^(?:next|previous) (?:page|day|week|month|year)$|^(?:more|older|newer|next|details)$/i;
  const changes =
    /^\W*(?:new|add|create|edit|rename|invite|write|compose|report|reply|delete|remove|cancel|archive|approve|reject|decline|accept|confirm|publish|save|send|assign|mark|resolve)\b(?!.*\b(?:account|payment|pay|card)\b)/i;
  const actions = kind === "actions";
  const never =
    /\b(?:log ?out|sign ?out|delete|remove|cancel|pay|buy|send|submit|save)\b/i;
  const found: Control[] = [];
  const all = [
    ...document.querySelectorAll<HTMLElement>("button,[role],summary"),
  ];
  for (const e of all) {
    const label = (e.getAttribute("aria-label") ?? e.innerText ?? "").trim();
    const role = e.getAttribute("role");
    const wanted = actions
      ? (e.localName === "button" || role === "button") && changes.test(label)
      : e.localName === "summary"
        ? !e.parentElement?.matches("details[open]")
        : role === "tab"
          ? e.getAttribute("aria-selected") !== "true"
          : (e.localName === "button" || role === "button") &&
            (e.getAttribute("aria-expanded") === "false" || more.test(label));
    if (
      !wanted ||
      (!actions && never.test(label)) ||
      e.matches(':disabled,[aria-disabled="true"],a[href]') ||
      (e.closest("form") &&
        (actions || e.matches('button:not([type="button"])'))) ||
      !e.getClientRects().length ||
      !e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
    )
      continue;
    const parts: string[] = [];
    for (
      let p: Element | null = e;
      p && p !== document.body;
      p = p.parentElement
    )
      parts.unshift(
        ":nth-child(" + ([...p.parentElement!.children].indexOf(p) + 1) + ")",
      );
    found.push({
      selector: ["body", ...parts].join(" > "),
      name: names?.(e) ?? "Control",
      // Used to tell buttons apart. It is never printed.
      label: label.replace(/\d+/g, "#"),
    });
  }
  return found.slice(0, 12);
}
const identity = (r: Request) =>
  r.method() + " " + r.url() + " " + (r.postData() ?? "");

export type ClickRead = Control & { id: string; read: Read };
// Click each control once and note which data it asks for.
export async function discoverClicks(
  browser: Browser,
  project: ProjectConfig,
  visit: Visit,
): Promise<ClickRead[]> {
  const origin = new URL(project.origin).origin;
  const allowed = [
    origin,
    ...(project.allowOrigins ?? []).map((v) => new URL(v).origin),
  ];
  const known = new Set<string>();
  let waiting = new Set<Request>(),
    fresh: Request[] = [];
  const start = async () => {
    const page = await createWatched();
    if (page) await page.evaluate(measureControls);
    return page;
  };
  const useful = (r: Request) =>
    ["fetch", "xhr"].includes(r.resourceType()) &&
    r.method() !== "HEAD" &&
    isRead(r, project.postReads) &&
    allowed.includes(new URL(r.url()).origin) &&
    !("rsc" in r.headers()) &&
    impactOf(
      {
        url: r.url(),
        method: r.method(),
        type: r.resourceType(),
        headers: r.headers(),
      },
      "failed",
      origin,
      project.ignoreBlocked,
    ) !== "note";
  async function createWatched() {
    waiting = new Set();
    const page = await open(browser, project, visit);
    page?.on("request", (r) => {
      if (!useful(r)) return;
      waiting.add(r);
      fresh.push(r);
    });
    page?.on("requestfinished", (r) => waiting.delete(r));
    page?.on("requestfailed", (r) => waiting.delete(r));
    return page;
  }
  let page = await start();
  if (!page) return [];
  const found: ClickRead[] = [];
  try {
    // What the page asks for again by itself does not belong to a click.
    await pause(500);
    const controls = await page.evaluate(openers, "reads" as const);
    const path = new URL(page.url()).pathname;
    for (const control of controls) {
      for (const r of fresh) known.add(identity(r));
      fresh = [];
      const click = () =>
        page!
          .locator(control.selector)
          .click({ timeout: 1500 })
          .then(
            () => true,
            () => false,
          );
      // An earlier click may have changed the page.
      if (!(await click())) {
        await page.close();
        page = await start();
        if (!page) return found;
        fresh = [];
        if (!(await click())) continue;
      }
      await pause(400);
      for (let i = 0; waiting.size && i < 30; i++) await pause(100);
      const request = fresh.find((r) => !known.has(identity(r)));
      if (request) {
        const read = describe(
          request,
          origin,
          [...new Set(new URL(request.url()).searchParams.keys())].slice(0, 20),
        )[0];
        // A repair can move the control, so its place is not part of the id.
        const id = digest([control.name, read.id]).slice(0, 8);
        const twins = found.filter((f) => f.id.startsWith(id)).length;
        found.push({
          ...control,
          read,
          id: twins ? id + "-" + (twins + 1) : id,
        });
      }
      if (new URL(page.url()).pathname !== path) {
        await page.close();
        page = await start();
        if (!page) return found;
      } else await page.keyboard.press("Escape").catch(() => {});
    }
    return found;
  } finally {
    await page?.close().catch(() => {});
  }
}

export type Outcome = {
  status: "passed" | "broke" | "look-at";
  reason?: string;
  next?: string;
};
export const unsure = (reason: string): Outcome => ({
  status: "look-at",
  reason,
});
// The save check words its advice for scenario files.
export const unclearReason = (error: unknown) =>
  error instanceof Error
    ? error.message.replace(
        /\s*Name the message with error\.?$/,
        " If it is one, run verify again with its selector as --error-marker=SELECTOR.",
      )
    : "It is not clear";
// A defect only counts when it happens again on a fresh page.
export async function repeated(run: () => Promise<Outcome | undefined>) {
  const first = await run();
  if (first?.status !== "broke") return first;
  return (await run())?.status === "broke"
    ? { ...first, reason: first.reason + ". Repeated 2 of 2" }
    : unsure("It failed once and not the second time. " + first.reason);
}
// What the click should have added, compared with what the failed one shows.
export function judgeClick(
  before: PageText,
  good: PageText,
  after: PageText,
  failure: FailureUi,
  explicit = false,
): Outcome {
  // Text that comes without the click says nothing about it.
  const own = good.own;
  if (own?.size)
    [before, good, after] = [before, good, after].map((p) => ({
      ...p,
      lines: p.lines.filter((line) => !own.has(same(line))),
    }));
  if (failure.kind === "error-shown") return { status: "passed" };
  if (failure.retrying)
    return {
      status: "look-at",
      reason: "The page was still sending the failing request",
    };
  if (failure.kind === "blank")
    return {
      status: "broke",
      reason: "The page went blank after the request failed",
      next: "Catch the error and show a message with a way to try again.",
    };
  if (failure.kind === "stuck-loading")
    return {
      status: "broke",
      reason: "The page kept loading and never showed an error",
      next: "Show a message when the request fails.",
    };
  const known = new Set(before.lines.map(same)),
    loaded = new Set(good.lines.map(same)),
    now = new Set(after.lines.map(same));
  const added = [...loaded].filter((line) => !known.has(line));
  const more = good.lines.length - before.lines.length;
  const missing = added.length
    ? added.some((line) => !now.has(line))
    : more > 0
      ? after.lines.length < good.lines.length
      : good.media > before.media && after.media < good.media;
  // Without a visible difference, there is nothing that could be missing.
  if (!added.length && more <= 0 && good.media <= before.media)
    return unsure(
      "The click showed nothing new even when its request worked, so it is not clear what a failure hides",
    );
  if (fellToZero(good.lines, after.lines))
    return {
      status: "broke",
      reason:
        "The request failed, and the page showed 0 where it usually shows another number, without an error message",
      next: "Show an error message with a way to try again instead of a count of 0.",
    };
  if (!missing)
    // Without data, the page cannot show whether it hides the failure.
    return added.some((line) => isEmptyState(line) && now.has(line))
      ? {
          status: "look-at",
          reason:
            "After the request failed, the page said that there is nothing to show, the same as when the request works. A person cannot tell a failure from an empty list",
          next: "Show an error message when the request fails. If the page already does, test it with data.",
        }
      : { status: "passed" };
  if (
    !explicit &&
    after.lines.some(
      (line) =>
        !known.has(same(line)) &&
        !loaded.has(same(line)) &&
        /\p{L}{2}/u.test(line) &&
        !isEmptyState(line),
    )
  )
    return {
      status: "look-at",
      reason:
        "The page shows new text that was not recognized as an error message",
      next: "Give its selector as the error marker.",
    };
  return after.lines.some(
    (line) =>
      !known.has(same(line)) && !loaded.has(same(line)) && isEmptyState(line),
  )
    ? {
        status: "broke",
        reason:
          "The request failed, and the page said that there is nothing to show",
        next: "Show an error message with a way to try again instead of the empty state.",
      }
    : {
        status: "broke",
        reason: "The request failed, and the page showed no data and no error",
        next: "Show a message with a way to try again when the request fails.",
      };
}
export async function checkClick(
  browser: Browser,
  project: ProjectConfig,
  visit: Visit,
  { selector, read }: ClickRead,
  // Told about each error, and whether a screen reader is told as well.
  heard?: (announced: boolean | undefined) => void,
  // What the page shows without any click.
  alone: LineCounts = new Map(),
): Promise<Outcome> {
  const input: ScanInput = {
    path: visit.path,
    ...read.input,
    loading: visit.loading,
    errorMarker: visit.errorMarker,
    timeoutMs: visit.timeoutMs,
  };
  const origin = new URL(project.origin).origin;
  async function run<T>(
    fault: boolean,
    reference: PageText | undefined,
    use: (
      page: Page,
      watch: Awaited<ReturnType<typeof watchRead>>,
      before: PageText,
    ) => Promise<T>,
  ) {
    const page = await open(browser, project, visit);
    if (!page) return;
    try {
      const before = await text(page, visit);
      const watch = await watchRead(
        page,
        origin,
        input,
        fault,
        undefined,
        fault,
        reference,
      );
      await page.locator(selector).click({ timeout: 3000 });
      return await use(page, watch, before);
    } catch {
      return;
    } finally {
      await page.close().catch(() => {});
    }
  }
  const normal = await run(false, undefined, async (page, watch, before) => {
    if (!(await watch.outcome()).ok) return;
    // Wait until the data is on the page and nothing more is added.
    let good = await text(page, visit),
      still = 0;
    for (let i = 0; i < 16 && still < 2; i++) {
      await pause(300);
      const now = await text(page, visit);
      const shows = now.lines.some((l) => !before.lines.includes(l));
      still =
        !now.busy && shows && now.lines.length === good.lines.length
          ? still + 1
          : 0;
      good = now;
    }
    return { before, good };
  });
  if (!normal) return unsure("The click could not be repeated");
  const own = addCounts(new Map(), alone);
  // Click again without a failure, and see whether the same message comes.
  const comesAnyway = async (message: LineCounts, ms: number) => {
    const all = () =>
      [...message].every(([line, count]) => (own.get(line) ?? 0) >= count);
    await run(false, undefined, async (page) => {
      const end = Date.now() + ms;
      while (!all() && Date.now() < end) {
        // Only the message. The rest is what the click is meant to show.
        const now = await countLines(page);
        addCounts(own, new Map([...now].filter(([line]) => message.has(line))));
        await pause(300);
      }
    });
    return all();
  };
  const failing = async (): Promise<Outcome | undefined> => {
    for (let i = 0; i < 3; i++) {
      const start = Date.now();
      const good = { ...normal.good, own };
      const found = await run(true, good, async (page, watch) => {
        const failure = await watch.afterRetries();
        if (!failure) return;
        const counts = await countLines(page);
        const said = new Set(failure.lines?.map(same));
        return {
          failure,
          after: await text(page, visit),
          message: new Map(
            [...counts].filter(([line]) => said.has(cleanText(line))),
          ),
        };
      });
      if (!found) return;
      const { failure, after, message } = found;
      if (failure.kind === "error-shown") {
        if (
          failure.via !== "marker" &&
          message.size &&
          (await comesAnyway(message, Date.now() - start + 1500))
        )
          continue;
        heard?.(failure.announced ?? failure.via === "alert");
      }
      return judgeClick(
        normal.before,
        good,
        after,
        failure,
        !!visit.errorMarker,
      );
    }
    return unsure(
      "The page keeps showing error messages that also come without a failure",
    );
  };
  return (
    (await repeated(failing)) ??
    unsure("The click did not send the same request again")
  );
}

type FormField = {
  index: number;
  kind: "text" | "select" | "check";
  value: string;
};
export type SimpleForm = {
  index: number;
  name: string;
  submit: string;
  // Text of the button and names of the fields, to find the form in the source.
  // They are never printed.
  label?: string;
  marks: string[];
  password: boolean;
  // Only selects and checkboxes.
  choices: boolean;
  fields: FormField[];
};
const fieldList =
  'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="image"]),select,textarea';
// Forms that made-up values can fill. Payment details, files and captchas need
// something real, so those forms are left alone.
function simpleForms(list: string): SimpleForm[] {
  const names = (window as unknown as Record<symbol, (e: Element) => string>)[
    Symbol.for("frontend-chaos.control-name")
  ];
  const shown = (e: Element) =>
    e.getClientRects().length > 0 &&
    e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  const values: Record<string, string> = {
    email: "test@example.com",
    tel: "5550100123",
    url: "https://example.com",
    date: "2030-01-15",
    time: "10:00",
    month: "2030-01",
    week: "2030-W03",
    "datetime-local": "2030-01-15T10:00",
    password: "Test-pass-123",
  };
  const found: SimpleForm[] = [];
  [...document.querySelectorAll("form")].forEach((form, index) => {
    if (!shown(form) || form.matches('[role="search"]')) return;
    const controls = [
      ...form.querySelectorAll<
        HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
      >(list),
    ];
    const hint = (e: Element) =>
      [e.getAttribute("name"), e.id, e.getAttribute("autocomplete")].join(" ");
    if (
      controls.length > 12 ||
      form.querySelector("iframe") ||
      controls.some(
        (e) =>
          /^(?:file|search)$/.test(e.type) ||
          /\bcc-|card|cvc|cvv|iban|captcha|one-time-code|\botp\b/i.test(
            hint(e),
          ),
      )
    )
      return;
    // A search field on its own is not a form that saves something.
    if (
      controls.length === 1 &&
      /^(?:q|s|query|search|filter|keywords?)$/i.test(controls[0].name)
    )
      return;
    const submit = [
      ...form.querySelectorAll<HTMLElement>(
        'button[type="submit"],button:not([type]),input[type="submit"]',
      ),
    ].filter(shown);
    // Two submit buttons can mean two different actions.
    if (submit.length !== 1) return;
    const fields: FormField[] = [];
    let empty = 0;
    const groups = new Set<string>();
    controls.forEach((e, at) => {
      if (!shown(e) || e.disabled) return;
      if (e instanceof HTMLSelectElement) {
        const option = [...e.options].find((o) => o.value && !o.disabled);
        if (!e.value && option)
          fields.push({ index: at, kind: "select", value: option.value });
        return;
      }
      if (e.readOnly || /^(?:range|color)$/.test(e.type)) return;
      if (e.type === "checkbox" || e.type === "radio") {
        const group = e.type + e.name;
        const wanted =
          e.type === "radio"
            ? !groups.has(group) &&
              !form.querySelector(
                'input[type="radio"][name="' +
                  CSS.escape(e.name) +
                  '"]:checked',
              )
            : e.required || /agree|accept|terms|consent|privacy/i.test(hint(e));
        groups.add(group);
        if (wanted && !(e as HTMLInputElement).checked)
          fields.push({ index: at, kind: "check", value: "" });
        return;
      }
      let value =
        values[e.type] ??
        (/mail/i.test(hint(e))
          ? values.email
          : /zip|postal/i.test(hint(e))
            ? "12345"
            : /phone|mobile/i.test(hint(e))
              ? values.tel
              : e instanceof HTMLTextAreaElement
                ? "Test message for this form"
                : "Test entry");
      if (e.type === "number") {
        const { min, max } = e as HTMLInputElement;
        value = min || (max && Number(max) < 1 ? max : "1");
      } else if (e.minLength > value.length)
        value = value.padEnd(e.minLength, " test");
      if (e.maxLength > 0) value = value.slice(0, e.maxLength);
      if (!e.value.trim()) empty++;
      fields.push({ index: at, kind: "text", value });
    });
    // Without text it may only filter what the page shows.
    const choices = !fields.some((f) => f.kind === "text");
    if (choices && !controls.some(shown)) return;
    found.push({
      index,
      name: names?.(submit[0]) ?? "Form",
      choices,
      label: (
        submit[0].innerText ||
        submit[0].getAttribute("value") ||
        submit[0].getAttribute("aria-label") ||
        ""
      ).trim(),
      marks: controls
        .filter(shown)
        .map(
          (e) =>
            e.name ||
            e.getAttribute("placeholder") ||
            e.getAttribute("aria-label") ||
            "",
        )
        .filter(Boolean),
      submit: 'button[type="submit"],button:not([type]),input[type="submit"]',
      password: controls.some((e) => e.type === "password"),
      // Keep what an edit form already shows, except for one changed field.
      fields: empty
        ? fields.filter(
            (f) => f.kind !== "text" || !controls[f.index].value.trim(),
          )
        : fields.filter(
            (f, i) =>
              f.kind !== "text" ||
              i === fields.findIndex((other) => other.kind === "text"),
          ),
    });
  });
  return found;
}
export async function findForms(
  browser: Browser,
  project: ProjectConfig,
  visit: Visit,
) {
  const page =
    (await open(browser, project, visit)) ??
    (await open(browser, project, visit));
  if (!page) throw Error("The page did not open again");
  try {
    return await formsOn(page);
  } catch {
    return [];
  } finally {
    await page.close().catch(() => {});
  }
}
export async function formsOn(page: Page) {
  await page.evaluate(measureControls);
  return page.evaluate(simpleForms, fieldList);
}
const telemetry =
  /\/(?:track(?:ing)?|analytics|telemetry|metrics|events?|logs?|collect|beacon|vitals)(?:\/|$)/i;
export const saveReasons: Record<SaveProblem, string> = {
  "false-success": "The page showed a success message after the save failed",
  "no-error": "The save failed and the page showed no error message",
  "still-loading": "The save failed and the page kept loading",
  "lost-text": "The save failed and what the user entered was gone",
  "dead-retry": "The retry button did not send the request again",
};
// A request of the app that would change data.
export function isWrite(r: Request, project: ProjectConfig) {
  const origin = new URL(project.origin).origin,
    url = new URL(r.url());
  return (
    !isRead(r, project.postReads) &&
    ["fetch", "xhr"].includes(r.resourceType()) &&
    (url.origin === origin ||
      (project.allowOrigins ?? []).some(
        (v) => new URL(v).origin === url.origin,
      )) &&
    !telemetry.test(url.pathname) &&
    !isLiveSignIn(url.pathname) &&
    impactOf(
      {
        url: r.url(),
        method: r.method(),
        type: r.resourceType(),
        headers: r.headers(),
      },
      "write",
      origin,
      project.ignoreBlocked,
    ) !== "note"
  );
}
// What the page does while nobody touches it.
export type Alone = { writes: ReadonlySet<string>; lines: LineCounts };
export const nothingAlone = (): Alone => ({
  writes: new Set(),
  lines: new Map(),
});
// Watch the page without touching it. What it sends or says now does not belong
// to any button or failure. Nothing of it reaches the server.
export async function watchAlone(
  browser: Browser,
  project: ProjectConfig,
  visit: Visit,
  ms = 10000,
): Promise<Alone> {
  const writes = new Set<string>(),
    lines: LineCounts = new Map();
  const page = await open(browser, project, visit, false, (p) =>
    p.on("request", (r) => {
      if (!r.isNavigationRequest() && isWrite(r, project)) writes.add(keyOf(r));
    }),
  );
  try {
    const start = Date.now();
    // Late notices come from services that cannot be reached. A page that had
    // nothing blocked needs less time.
    const calm = () =>
      !writes.size && !observations.get(page!)?.summary().blocked;
    while (page && Date.now() - start < (calm() ? ms / 2 : ms)) {
      addCounts(lines, await countLines(page));
      await pause(400);
    }
  } catch {
    // It may leave by itself. What was seen until then still counts.
  } finally {
    await page?.close().catch(() => {});
  }
  return { writes, lines };
}
const keyOf = (r: Request) => r.method() + " " + new URL(r.url()).pathname;
// Judge a failed save. A message that the page also shows by itself is no
// answer to the save, but it is no proof that the save was silent either.
export async function judgeSave(
  page: Page,
  check: Parameters<typeof judgeFailedSave>[1],
  options: Parameters<typeof judgeFailedSave>[2],
  own: LineCounts,
) {
  const { before } = options;
  const problems = await judgeFailedSave(page, check, {
    ...options,
    before: {
      ...before,
      lines: [...before.lines, ...own.keys()],
      retries:
        before.retries ||
        [...own.keys()].filter((l) => /^(?:try again|retry)\b/.test(l)).length,
    },
  });
  if (!check.error && problems.includes("no-error")) {
    const known = new Set(before.lines.map(same));
    const { errors } = await page.evaluate(noticeLines);
    const late = errors.filter((l) => !known.has(same(l)) && own.has(same(l)));
    if (errorLines(late, []).length)
      throw Error(
        "The only error message on the page also shows when nothing was sent, so it is not clear that the user learns about this failure",
      );
  }
  return problems;
}
// Wait until the page sends something. False when it never does.
export async function arrived(
  state: { writes: unknown[]; left: boolean },
  tenths = 30,
) {
  for (let i = 0; i < tenths && !state.writes.length && !state.left; i++)
    await pause(100);
  return state.writes.length > 0;
}
function isGraphql(r: Request) {
  if (/graphql/i.test(new URL(r.url()).pathname)) return true;
  try {
    return typeof JSON.parse(r.postData() ?? "").query === "string";
  } catch {
    return false;
  }
}
// The body is undefined when the browser does not show it, as with a file.
type Sent = { url: string; body: string | null | undefined };
const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
// Whether a request carries at least one of the typed values. Undefined means
// that the request cannot tell, for example because its body is encrypted.
export function carriesTyped(
  requests: Sent[],
  typed: string[],
): boolean | undefined {
  // Apps rewrite numbers and dates and hash passwords. Other text stays.
  const values = typed
    .filter(
      (v) =>
        v !== "Test-pass-123" && (/[a-z]{2}/i.test(v) || /^\d{10}$/.test(v)),
    )
    .map((v) => plain(v.replace(/^https?:\/\//, "")))
    .filter((v) => v.length >= 4);
  if (!values.length || !requests.length) return;
  const all = requests.map((r) => {
    const raw = r.url + " " + (r.body ?? "");
    try {
      return decodeURIComponent(raw.replace(/\+/g, " "));
    } catch {
      return raw;
    }
  });
  if (all.some((s) => values.some((v) => plain(s).includes(v)))) return true;
  if (requests.some((r) => r.body === undefined)) return;
  const bodies = requests.map((r) => r.body ?? "").join(" ");
  if (/[\w+/=]{40,}|[^\t\n\r\x20-\x7e\u00a0-\ufffc]/.test(bodies)) return;
  return false;
}
const scope = (form: SimpleForm) => "form >> nth=" + form.index + " >> ";
const fieldSelector = (form: SimpleForm, f: FormField) =>
  scope(form) + "css=" + fieldList + " >> nth=" + f.index;
export const submitButton = (page: Page, form: SimpleForm) =>
  page.locator(scope(form) + "css=" + form.submit).filter({ visible: true });
export async function fill(page: Page, form: SimpleForm) {
  for (const f of form.fields) {
    const target = page.locator(fieldSelector(form, f));
    if (f.kind === "select")
      await target.selectOption(f.value, { timeout: 2000 });
    else if (f.kind === "check") await target.check({ timeout: 2000 });
    else await target.fill(f.value, { timeout: 2000 });
  }
}
// Fill the form and press its button. Every write gets a made-up answer, so
// nothing reaches the server.
export async function checkForm(
  browser: Browser,
  project: ProjectConfig,
  visit: Visit,
  form: SimpleForm,
  fixes: Record<SaveProblem, string>,
  heard?: (announced: boolean | undefined) => void,
  // What the page does without any click, such as an automatic save.
  alone: Alone = nothingAlone(),
): Promise<{
  failed?: Outcome;
  double?: Outcome;
  sent?: Outcome;
  session?: Outcome;
  rejected?: Outcome;
  silent?: boolean;
  // After the click, only requests were seen that the page also sends itself.
  mixed?: boolean;
  // It was found, and then could not be opened or filled.
  untested?: boolean;
  // Method and path of the save.
  request?: string;
}> {
  const origin = new URL(project.origin).origin;
  // What the last run sent. It stays in memory and is never reported.
  let requests: Sent[] = [];
  let lastKey: string | undefined;
  let pressed = 0;
  let mixed = false;
  const values = form.fields
    .filter((f) => f.kind === "text")
    .map((f) => f.value);
  // A request that the page also sends by itself is the save only if it brings
  // the typed text and follows the click at once.
  const belongs = (r: Request, started: boolean) => {
    if (!alone.writes.has(keyOf(r))) return true;
    const soon = Date.now() - pressed <= 800;
    if (soon) mixed = true;
    return (
      (started || soon) &&
      carriesTyped([{ url: r.url(), body: r.postData() }], values) === true
    );
  };
  // How this app marks a good answer, such as {"ok": true}. An app that does
  // this can also say no with status 200.
  let flag: "ok" | "success" | undefined;
  const learn = (page: Page) =>
    page.on("response", async (r) => {
      if (
        r.request().method() !== "GET" ||
        new URL(r.url()).origin !== origin ||
        !(r.headers()["content-type"] ?? "").includes("json")
      )
        return;
      const body = await r.json().catch(() => undefined);
      flag ??= (["ok", "success"] as const).find((k) => body?.[k] === true);
    });
  async function run<T>(
    answer: (route: Route) => Promise<void>,
    use: (
      page: Page,
      state: { writes: { key: string; at: number }[]; left: boolean },
    ) => Promise<T>,
    // The server no longer knows the user, from the first write on.
    expired = false,
  ): Promise<T | undefined> {
    requests = [];
    const page = await open(browser, project, visit, false, learn);
    if (!page) return;
    const state = {
      writes: [] as { key: string; at: number }[],
      left: false,
    };
    pressed = 0;
    try {
      await page.route("**/*", async (route) => {
        const r = route.request();
        const url = new URL(r.url());
        if (r.isNavigationRequest()) {
          state.left = true;
          // An empty answer keeps the page open, so its storage can be read.
          return expired ? route.fulfill({ status: 204 }) : route.abort();
        }
        if (
          expired &&
          state.writes.length &&
          ["fetch", "xhr"].includes(r.resourceType()) &&
          url.origin === origin
        ) {
          if (isWrite(r, project) && belongs(r, true))
            state.writes.push({ key: keyOf(r), at: Date.now() });
          return signedOut(route).catch(() => {});
        }
        if (!isWrite(r, project)) return route.fallback();
        if (!belongs(r, state.writes.length > 0))
          return answer(route).catch(() => {});
        state.writes.push({ key: keyOf(r), at: Date.now() });
        lastKey ??= keyOf(r);
        const type = r.headers()["content-type"];
        requests.push({
          url: r.url(),
          body: r.postData() ?? (type ? undefined : null),
        });
        await answer(route).catch(() => {});
      });
      await fill(page, form);
      return await use(page, state);
    } catch {
      return;
    } finally {
      await page.close().catch(() => {});
    }
  }
  const selectorOf = (f: FormField) => fieldSelector(form, f);
  const button = (page: Page) => {
    pressed = Date.now();
    return submitButton(page, form);
  };
  const refuse = (route: Route) =>
    pause(100).then(() =>
      route.fulfill({ status: 500, json: { error: "Temporary test outage" } }),
    );
  const signedOut = (route: Route) =>
    route.fulfill({ status: 401, json: { error: "Session expired" } });

  // The save works, but the server does not accept these values.
  const message = "Check the values and try again.";
  const reject = async (route: Route) => {
    await pause(100);
    const graphql = isGraphql(route.request());
    return route.fulfill(
      graphql
        ? { status: 200, json: { data: null, errors: [{ message }] } }
        : flag
          ? { status: 200, json: { [flag]: false, message, error: message } }
          : { status: 422, json: { message, error: message } },
    );
  };
  type Failed =
    | { sent: false; left: boolean }
    | {
        sent: true;
        problems?: SaveProblem[];
        unclear?: string;
        leaves?: boolean;
        lost?: boolean;
      };
  const typed = form.fields.filter((f) => f.kind === "text");
  const failing = (expired = false, answer = refuse) =>
    run<Failed>(
      expired ? signedOut : answer,
      (page, state) => use(page, state, expired),
      expired,
    );
  async function use(
    page: Page,
    state: { writes: { key: string; at: number }[]; left: boolean },
    expired: boolean,
  ): Promise<Failed> {
    const dialogs: string[] = [];
    page.on("dialog", (d) => {
      if (d.type() === "alert") dialogs.push(d.message());
      void d.dismiss().catch(() => {});
    });
    const before = await beforeSave(
      page,
      form.fields.flatMap((f) => (f.kind === "check" ? [] : [selectorOf(f)])),
    );
    const start = new URL(page.url()).pathname;
    const quiet = await page.evaluate(noticeLines);
    await button(page).click({ timeout: 2000 });
    if (!(await arrived(state))) return { sent: false, left: state.left };
    // The page may leave to a sign-in page. A draft must survive that.
    const away = async () => {
      if (!state.left && new URL(page.url()).pathname === start) return;
      const kept = await page
        .evaluate(
          (values) => {
            const stored = JSON.stringify([
              { ...sessionStorage },
              { ...localStorage },
            ]);
            return values.every((v) => stored.includes(v));
          },
          typed.map((f) => f.value),
        )
        .catch(() => undefined);
      return kept === undefined
        ? {
            sent: true as const,
            unclear: "The page left before its text could be checked",
          }
        : { sent: true as const, leaves: true, lost: !kept };
    };
    const watchLeaving = async () => {
      for (let i = 0; expired && i < 8; i++) {
        const gone = await away();
        if (gone) return gone;
        await pause(100);
      }
    };
    const gone = await watchLeaving();
    if (gone) return gone;
    try {
      const problems = await judgeSave(
        page,
        {
          failedSave: "form",
          success: "frontend-chaos-none",
          error: visit.errorMarker,
        },
        {
          before,
          earlySuccess: false,
          dialogs,
          timeout: Math.min(visit.timeoutMs, 6000),
          sent: () => state.writes.length,
          lastSent: () => state.writes.at(-1)!.at,
        },
        alone.lines,
      );
      const late = expired && (await away());
      if (late) return late;
      if (!problems.length) {
        const now = await page.evaluate(noticeLines);
        const own = (l: string) => alone.lines.has(same(l));
        const errors = errorLines(
          now.errors.filter((l) => !quiet.errors.includes(l) && !own(l)),
          now.empty.filter((l) => !quiet.empty.includes(l) && !own(l)),
        );
        if (errors.length) heard?.(await page.evaluate(isAnnounced, errors));
      }
      return { sent: true, problems };
    } catch (error) {
      const late = expired && (await away());
      if (late) return late;
      return {
        sent: true,
        unclear: unclearReason(error),
      };
    }
  }
  const first = (await failing()) ?? (await failing());
  if (!first) return { untested: true };
  if (!first.sent)
    return first.left || form.choices
      ? {}
      : mixed
        ? { mixed }
        : { silent: true };
  const request = lastKey;
  let sent: Outcome | undefined;
  const carried = carriesTyped(requests, values);
  if (carried) sent = { status: "passed" };
  else if (carried === false) {
    // Some apps create an empty record first and send the text after that, so
    // let the first request succeed and watch what follows.
    await run(
      (route) =>
        route.fulfill({ status: 201, json: { id: "1", success: true } }),
      async (page, state) => {
        await button(page).click({ timeout: 2000 });
        if (await arrived(state)) await pause(1500);
      },
    );
    const again = carriesTyped(requests, values);
    if (again) sent = { status: "passed" };
    else if (again === false)
      sent = {
        status: "broke",
        reason:
          "The request was sent without anything that was typed into the form. Repeated 2 of 2",
        next: "Put the values of the fields in the body of the request.",
      };
  }
  let failed: Outcome;
  if (!first.problems)
    failed = {
      status: "look-at",
      reason: first.unclear,
    };
  else if (!first.problems.length) failed = { status: "passed" };
  else {
    const second = await failing();
    const both = first.problems.filter(
      (p) => second?.sent && second.problems?.includes(p),
    );
    failed = both.length
      ? {
          status: "broke",
          reason:
            both.map((p) => saveReasons[p]).join(". ") + ". Repeated 2 of 2",
          next: both.map((p) => fixes[p]).join(" "),
        }
      : {
          status: "look-at",
          reason:
            "It failed once and not the second time. " +
            saveReasons[first.problems[0]],
        };
  }
  // Keep the first request open, as a slow server would.
  const twice = () =>
    run(
      (route) => pause(900).then(() => refuse(route)),
      async (page, state) => {
        await button(page).dblclick({ timeout: 2000 });
        if (!(await arrived(state))) return 0;
        await pause(600);
        const { key } = state.writes[0];
        return state.writes.filter((w) => w.key === key).length;
      },
    );
  let count = await twice();
  if (count && count > 1) count = Math.min(count, (await twice()) ?? 0);
  // A sign-in form is not used by someone who is signed in. A save that already
  // handles failures badly would only be reported twice.
  const session =
    failed.status === "passed" && !form.password
      ? await repeated(async () => {
          const found = await failing(true);
          if (!found?.sent) return;
          if (found.leaves)
            return found.lost && typed.length
              ? {
                  status: "broke",
                  reason:
                    "The session expired, and the page left without keeping what the user entered",
                  next: "Keep the text until the user has signed in again, for example in sessionStorage.",
                }
              : { status: "passed" };
          if (!found.problems)
            return unsure(found.unclear ?? "It is not clear");
          const problems = found.problems.filter((p) => p !== "dead-retry");
          return problems.length
            ? {
                status: "broke",
                reason: problems
                  .map((p) =>
                    saveReasons[p]
                      .replace("the save failed", "the session expired")
                      .replace("The save failed", "The session expired"),
                  )
                  .join(". "),
                next: "Handle a 401 answer. Say that the session ended and keep the text.",
              }
            : { status: "passed" };
        })
      : undefined;
  const rejected =
    failed.status === "passed"
      ? await repeated(async () => {
          const found = await failing(false, reject);
          if (!found?.sent) return;
          if (!found.problems)
            return unsure(found.unclear ?? "It is not clear");
          // Sending the same values again would not help.
          const problems = found.problems.filter((p) => p !== "dead-retry");
          return problems.length
            ? {
                status: "broke",
                reason: problems
                  .map((p) =>
                    saveReasons[p]
                      .replace(
                        "the save failed",
                        "the server refused the values",
                      )
                      .replace(
                        "The save failed",
                        "The server refused the values",
                      ),
                  )
                  .join(". "),
                next: "Read the answer before you say that it worked. Show why the values were refused.",
              }
            : { status: "passed" };
        })
      : undefined;
  return {
    request,
    failed,
    sent,
    session,
    rejected,
    double: !count
      ? undefined
      : count > 1
        ? {
            status: "broke",
            reason:
              "A double click sent " + count + " requests. Repeated 2 of 2",
            next: "Ignore more clicks until the first request has finished.",
          }
        : { status: "passed" },
  };
}
