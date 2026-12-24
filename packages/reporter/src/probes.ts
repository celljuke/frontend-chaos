import type { Page } from "playwright";
import { measureControls } from "@frontend-chaos/playwright";

// Browser function also embedded in the generated regression.
export async function readyAssets(limit = 2000) {
  const visible = (el: Element) => {
    const b = el.getBoundingClientRect();
    return (
      b.width &&
      b.height &&
      b.left < innerWidth &&
      b.right > 0 &&
      b.top < innerHeight &&
      b.bottom > 0 &&
      el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
    );
  };
  const imgs = [...document.images].filter(visible);
  const urls = new Set<string>();
  for (const el of document.querySelectorAll("*")) {
    if (!visible(el)) continue;
    const bg = getComputedStyle(el).backgroundImage;
    for (const m of bg.matchAll(/url\("([^"]+)"\)/g)) {
      if (m[1].startsWith(location.origin + "/") || m[1].startsWith("data:"))
        urls.add(m[1]);
    }
  }
  const state = {
    images: imgs.length,
    backgrounds: urls.size,
    decoded: 0,
    failed: 0,
    fonts: false,
    stable: false,
  };
  let done = false;
  const wait = async () => {
    await Promise.all([
      document.fonts.ready.then(() => {
        state.fonts = true;
      }),
      ...[
        ...imgs,
        ...Array.from(urls, (url) => {
          const i = new Image();
          i.src = url;
          return i;
        }),
      ].map(async (i) => {
        try {
          await i.decode();
          state.decoded++;
        } catch {
          state.failed++;
        }
      }),
    ]);
    let prev = "",
      steady = 0;
    while (!done && steady < 2) {
      await new Promise<void>((r) => requestAnimationFrame(() => r()));
      const key = [
        document.body.scrollWidth,
        document.body.scrollHeight,
        ...[...document.querySelectorAll("button,img,input,main")]
          .slice(0, 100)
          .map((el) => JSON.stringify(el.getBoundingClientRect())),
      ].join(",");
      steady = key === prev ? steady + 1 : 0;
      prev = key;
    }
    state.stable = steady >= 2;
  };
  let timer: number | undefined;
  await Promise.race([
    wait(),
    new Promise<void>((r) => {
      timer = window.setTimeout(r, limit);
    }),
  ]);
  clearTimeout(timer);
  done = true;
  return {
    ...state,
    pending: state.images + state.backgrounds - state.decoded - state.failed,
  };
}

// Name the parts of the page that measureControls cannot see.
export function unmeasuredAreas() {
  const controls =
    'button,input,select,textarea,a[href],summary,[role="button"],[tabindex]:not([tabindex="-1"])';
  const shown = (el: Element) => {
    const r = el.getBoundingClientRect();
    return (
      r.width > 1 &&
      r.height > 1 &&
      el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
    );
  };
  const total = { frames: 0, shadowControls: 0 };
  function visit(root: Document | ShadowRoot, shadow: boolean) {
    if (shadow)
      total.shadowControls += [...root.querySelectorAll(controls)].filter(
        shown,
      ).length;
    for (const el of root.querySelectorAll("*")) {
      if (el instanceof HTMLIFrameElement && shown(el)) {
        const doc = el.contentDocument;
        // An opaque frame may contain controls. An empty readable frame does not.
        if (!doc || [...doc.querySelectorAll(controls)].some(shown))
          total.frames++;
      }
      // Development toolbars are not part of the app.
      if (
        el.shadowRoot &&
        !["nextjs-portal", "astro-dev-toolbar"].includes(el.localName)
      )
        visit(el.shadowRoot, true);
    }
  }
  visit(document, false);
  return total.frames || total.shadowControls ? total : undefined;
}

export async function focusAudit(
  page: Page,
  activation?: { trigger: string; dialog: string; key: string },
) {
  const order: string[] = [],
    issues: string[] = [];
  let repeated = false;
  const visited = await page.evaluateHandle(() => [] as Element[]);
  const count = await page
    .locator("button,input,select,textarea,a[href],[tabindex]")
    .count();
  await page.bringToFront();
  // Scroll probes can change the sequential focus navigation starting point.
  await page.evaluate(() => {
    const start = document.createElement("span");
    start.tabIndex = -1;
    document.body.prepend(start);
    start.focus({ preventScroll: true });
    start.remove();
  });
  for (let i = 0; i < Math.min(60, count + 2); i++) {
    await page.keyboard.press("Tab");
    const step = await page.evaluate((seen) => {
      const e = document.activeElement;
      if (!e || e === document.body) return null;
      const r = e.getBoundingClientRect(),
        style = getComputedStyle(e),
        hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      // Compare nodes. Positions shift when a list renders other rows.
      const again = seen.indexOf(e);
      if (again < 0) seen.push(e);
      const tabbable = [
        ...document.querySelectorAll<HTMLElement>(
          "button,input,select,textarea,a[href],[tabindex]",
        ),
      ].filter(
        (n) =>
          n.tabIndex >= 0 &&
          !n.matches(":disabled,input[type=radio]") &&
          !n.closest("[inert]") &&
          n.checkVisibility({ checkVisibilityCSS: true }),
      );
      const nameOf = (
        window as unknown as Record<
          symbol,
          ((e: Element) => string) | undefined
        >
      )[Symbol.for("frontend-chaos.control-name")];
      const position =
        e.localName +
        " #" +
        ([...document.querySelectorAll(e.localName)].indexOf(e) + 1);
      const name = nameOf?.(e);
      return {
        id: name ? name + " · " + position : position,
        again,
        // Going back to the start after the last control is normal.
        wrapped: again === 0 && tabbable.every((n) => seen.includes(n)),
        obscured: !hit || !e.contains(hit),
        indicator: style.outlineStyle !== "none" || style.boxShadow !== "none",
        dialog: !!e.closest('dialog,[role="dialog"]'),
      };
    }, visited);
    if (!step) {
      if (i === 0) continue;
      break;
    }
    if (step.again >= 0) {
      if (!step.dialog && !step.wrapped)
        issues.push("Possible focus cycle at " + step.id);
      repeated = true;
      break;
    }
    order.push(step.id);
    if (step.obscured) issues.push("Focus obscured at " + step.id);
    if (!step.indicator) issues.push("Check focus styling at " + step.id);
  }
  if (count && !order.length)
    issues.push("No focusable control reached by Tab");
  if (
    !repeated &&
    order.length > 1 &&
    (await page.evaluate(() => document.activeElement !== document.body))
  ) {
    await page.keyboard.press("Shift+Tab");
    const back = await page.evaluate(
      (seen) => document.activeElement === seen.at(-2),
      visited,
    );
    if (!back) issues.push("Review reverse focus order before " + order.at(-1));
  }
  if (activation) {
    const trigger = page.locator(activation.trigger),
      dialog = page.locator(activation.dialog);
    await trigger.focus();
    await trigger.press(activation.key);
    await dialog.waitFor({ state: "visible", timeout: 2500 });
    if (!(await dialog.evaluate((e) => e.contains(document.activeElement))))
      issues.push("Focus did not enter dialog");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden", timeout: 2500 });
    await page.evaluate(
      () =>
        new Promise<void>((r) =>
          requestAnimationFrame(() => requestAnimationFrame(() => r())),
        ),
    );
    if (!(await trigger.evaluate((e) => document.activeElement === e)))
      issues.push("Focus did not return to trigger");
  }
  await visited.dispose();
  return { order, issues, unstable: [] as string[] };
}
// Element numbers shift between loads, so compare the rest of the text.
export const focusKey = (issue: string) => issue.replace(/ #\d+$/, "");
export async function virtualAudit(
  page: Page,
  max: number,
  onWindow?: (
    index: number,
    frame: {
      offset: number;
      rows: { index: number; top: number; bottom: number }[];
      end: boolean;
    },
    geometry: ReturnType<typeof measureControls>,
  ) => Promise<void> | void,
) {
  const setup = await page.evaluateHandle(() => {
    const item = [
      ...document.querySelectorAll(
        "[data-index],[aria-rowindex],[data-chaos-row]",
      ),
    ].find((el) => el.getClientRects().length);
    for (let p = item?.parentElement; p; p = p.parentElement)
      if (
        /auto|scroll/.test(getComputedStyle(p).overflowY) &&
        p.scrollHeight > p.clientHeight
      )
        return p;
    return item ? document.scrollingElement : null;
  });
  const root = setup.asElement();
  if (!root)
    return { rows: 0, windows: 0, issues: ["No rendered row markers found"] };
  const top = await root.evaluate((e) => e.scrollTop);
  const seen = new Set<number>(),
    issues = new Set<string>();
  let windows = 0;
  try {
    for (let i = 0; i <= Math.min(max, 60); i++) {
      const frame = await root.evaluate(
        async (e, n) => {
          e.scrollTo({
            top: n < 0 ? e.scrollHeight : Math.floor(n * e.clientHeight * 0.8),
            behavior: "instant",
          });
          await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          );
          const start =
            e === document.scrollingElement ? 0 : e.getBoundingClientRect().top;
          const rows = [
            ...e.querySelectorAll(
              "[data-index],[aria-rowindex],[data-chaos-row]",
            ),
          ]
            .map((r, j) => {
              const b = r.getBoundingClientRect();
              return {
                index: Number(
                  r.getAttribute("data-index") ??
                    r.getAttribute("aria-rowindex") ??
                    r.getAttribute("data-chaos-row") ??
                    j,
                ),
                top: b.top - start,
                bottom: b.bottom - start,
              };
            })
            .filter((r) => r.bottom > 0 && r.top < e.clientHeight)
            .sort((a, b) => a.top - b.top);
          return {
            rows,
            offset: e.scrollTop,
            end: e.scrollTop + e.clientHeight >= e.scrollHeight - 1,
          };
        },
        i === Math.min(max, 60) || seen.size >= max ? -1 : i,
      );
      windows++;
      if (!frame.rows.length) issues.add("Empty rendered window");
      frame.rows.forEach((r, j) => {
        seen.add(r.index);
        if (j && r.top < frame.rows[j - 1].bottom - 1)
          issues.add("Overlapping rows");
        if (j && r.top > frame.rows[j - 1].bottom + 32)
          issues.add("Possible blank gap");
      });
      const geometry = await page.evaluate(measureControls, true);
      await onWindow?.(i, frame, geometry);
      for (const msg of geometry.errors) issues.add(msg);
      if (frame.end) break;
    }
  } finally {
    await root.evaluate(
      (el, y) => el.scrollTo({ top: y, behavior: "instant" }),
      top,
    );
    await page.evaluate(
      () =>
        new Promise<void>((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        ),
    );
    await setup.dispose();
  }
  return { rows: seen.size, windows, issues: [...issues] };
}
