import type { Page } from "playwright";
import type { Plan, Rule } from "@frontend-chaos/core";
import { errorLines, isEmptyState, readNotice } from "@frontend-chaos/ui";

export type SaveProblem =
  "false-success" | "no-error" | "still-loading" | "lost-text" | "dead-retry";
export type SaveCheck = {
  failedSave: string;
  success: string;
  error?: string;
  retry?: string;
};
type View = { lines: string[]; alerts: string[] };
type Field = { selector: string; value: string };
// The page as it was just before the click that sent the request.
export type BeforeSave = View & {
  fields: Field[];
  retries: number;
};
const retryName =
  /^(?:please )?(?:try|send|submit|save) again\b|^(?:retry|resend)\b/i;
const successText =
  /\b(?:thanks|thank you|success|successfully|saved|sent|submitted|created|updated|added|placed|received|confirmed|completed?|published|deleted|removed|done)\b/i;
const negated = /\b(?:not|never|without|cannot|yet to)\b|n['’]t\b/i;
const loadingText =
  /^(?:loading|saving|sending|submitting|processing|uploading|updating|creating|deleting|please wait)\b/i;
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
// Counters and times change without telling the user anything.
const same = (line: string) => line.toLowerCase().replace(/\d+/g, "#");
export const canFail = (rule: Rule) =>
  rule.method !== "GET" &&
  (rule.response.kind === "abort" ||
    (rule.response.kind === "json" && rule.response.status >= 400));

function readPage(): View {
  const lines = (text: string) => [
    ...new Set(
      text
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean),
    ),
  ];
  return {
    lines: lines(document.body.innerText).slice(0, 3000),
    alerts: [
      ...document.querySelectorAll<HTMLElement>(
        '[role="alert"],[aria-live="assertive"]',
      ),
    ]
      .filter((e) => {
        const box = e.getBoundingClientRect();
        return (
          box.width > 1 &&
          box.height > 1 &&
          e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
        );
      })
      .flatMap((e) => lines(e.innerText)),
  };
}
const retryButtons = (page: Page) =>
  page
    .getByRole("button", { name: retryName })
    .or(page.getByRole("link", { name: retryName }))
    .filter({ visible: true });
const isShown = async (page: Page, selector: string) =>
  (await page.locator(selector).filter({ visible: true }).count()) > 0;
// Undefined when the field is gone, hidden or not readable.
const valueOf = (page: Page, selector: string) =>
  page
    .locator(selector)
    .filter({ visible: true })
    .first()
    .evaluate(
      (e) =>
        e instanceof HTMLInputElement && e.type === "password"
          ? undefined
          : e instanceof HTMLInputElement ||
              e instanceof HTMLTextAreaElement ||
              e instanceof HTMLSelectElement
            ? e.value.trim()
            : (e as HTMLElement).innerText.trim(),
      undefined,
      { timeout: 250 },
    )
    .catch(() => undefined);

export async function beforeSave(
  page: Page,
  plan: Pick<Plan, "steps"> | string[],
): Promise<BeforeSave> {
  const selectors = new Set(
    Array.isArray(plan)
      ? plan
      : plan.steps.flatMap((s) =>
          s.op === "fill" || s.op === "select" ? [s.selector] : [],
        ),
  );
  const fields: Field[] = [];
  for (const selector of selectors) {
    const value = await valueOf(page, selector);
    if (value) fields.push({ selector, value });
  }
  return {
    ...(await page.evaluate(readPage)),
    fields,
    retries: await retryButtons(page).count(),
  };
}

// Judge what the user sees after the save failed. Throws when the page says
// something new that cannot be read, because that is not proof of a defect.
export async function judgeFailedSave(
  page: Page,
  check: SaveCheck,
  {
    before,
    earlySuccess,
    dialogs,
    timeout,
    sent,
    lastSent,
  }: {
    before: BeforeSave;
    // An optimistic page may show success early if it takes it back.
    earlySuccess: boolean;
    dialogs: string[];
    timeout: number;
    sent: () => number;
    lastSent: () => number;
  },
): Promise<SaveProblem[]> {
  const known = new Set(before.lines.map(same));
  const started = Date.now();
  let view: View = { lines: [], alerts: [] },
    fresh: string[] = [],
    errorAt: number | undefined,
    success = false;

  // Apps may retry on their own first. Wait for the last attempt.
  while (
    Date.now() <
    Math.min(Math.max(started, lastSent()) + timeout, started + 30000)
  ) {
    try {
      success = await isShown(page, check.success);
      view = await page.evaluate(readPage);
      fresh = [
        ...view.lines.filter((line) => !known.has(same(line))),
        ...dialogs,
      ];
      const found = check.error
        ? await isShown(page, check.error)
        : errorLines(fresh, view.lines).length > 0 ||
          view.alerts.some(
            (line) =>
              !known.has(same(line)) &&
              !isEmptyState(line) &&
              !loadingText.test(line) &&
              (!successText.test(line) || negated.test(line)),
          );
      if (found) errorAt ??= Date.now();
    } catch (error) {
      // The page may be on its way to another address.
      if (page.isClosed()) throw error;
    }
    if (success && !earlySuccess) return ["false-success"];
    if (!success) earlySuccess = false;
    // A success message can still follow the error.
    if (errorAt && Date.now() - errorAt >= 500 && !success) break;
    await pause(50);
  }
  if (success) return ["false-success"];
  const lost = async () => {
    const text = (await page.evaluate(readPage)).lines.join("\n");
    for (const { selector, value } of before.fields)
      if (
        (await valueOf(page, selector)) !== value &&
        // A chat may keep the message in the list, marked as not sent.
        !text.includes(value)
      )
        return true;
    return false;
  };
  if (!errorAt) {
    if (fresh.some((line) => loadingText.test(line))) return ["still-loading"];
    if (
      fresh.some(
        (line) =>
          successText.test(line) &&
          !negated.test(line) &&
          !readNotice(line).error,
      )
    )
      return ["false-success"];
    if (
      !check.error &&
      fresh.some((line) => /\p{L}{2}/u.test(line) && !isEmptyState(line))
    )
      throw Error(
        "The page showed new text after the request failed, but it is not clear that it is an error message. Name the message with error",
      );
    return (await lost()) ? ["no-error", "lost-text"] : ["no-error"];
  }

  const button = check.retry
    ? page.locator(check.retry).filter({ visible: true })
    : before.retries
      ? undefined
      : retryButtons(page);
  if (!button || !(await button.count())) {
    if (check.retry)
      throw Error("The retry button was not found: " + check.retry);
    return (await lost()) ? ["lost-text"] : [];
  }
  const count = sent(),
    shown = view.lines.join("\n");
  const pressed = await button
    .first()
    .click({ timeout })
    .then(
      () => true,
      () => false,
    );
  const end = Date.now() + timeout;
  while (pressed && sent() === count && Date.now() < end) {
    // Some buttons lead back to the form, where the user can send it again.
    if (!check.retry && Date.now() > end - timeout + 1000) {
      const now = await page.evaluate(readPage).catch(() => undefined);
      if (now && now.lines.join("\n") !== shown) break;
    }
    await pause(50);
  }
  // A retry that sends the request again still has the text.
  if (sent() > count) return [];
  const changed =
    pressed && (await page.evaluate(readPage)).lines.join("\n") !== shown;
  return [
    ...((await lost()) ? (["lost-text"] as const) : []),
    ...(changed && !check.retry ? [] : (["dead-retry"] as const)),
  ];
}
