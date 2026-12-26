import type { Page, PageScreenshotOptions } from "playwright";

// Draw masks on the screenshot without changing page geometry. Never inspect or log values.
export const privateElements = [
  // Live locators resolve against every mounted window, including recycled rows.
  ':is([data-index],[data-chaos-row],[aria-rowindex],[role="row"],tr,li,[role="listitem"]) :is(img,svg image,canvas,[data-avatar],[class*="avatar" i],[style*="background" i][style*="url(" i])',
  ':is([data-index],[data-chaos-row],[aria-rowindex],[role="row"],tr,li,[role="listitem"]) :is([data-assignee],[aria-label*="assignee" i],[data-testid*="assignee" i],[data-testid*="avatar" i],[class*="assignee" i],svg.lucide-user,svg.lucide-user-round)',
  "input",
  "textarea",
  "select",
  "[contenteditable=true]",
  "[data-chaos-private]",
  "[autocomplete]",
  "[data-slot*=avatar i]",
  "[class*=avatar i] img",
  "img[class*=avatar i]",
  "header img",
  ':is([data-index],[data-chaos-row],[aria-rowindex],[role="row"],tr) [style*="background-image" i]',
  '[role="banner"] img',
  '[data-tour="user-actions"] img',
  "img[alt*=profile i]",
  "img[alt*=avatar i]",
  "img[src*=avatar i]",
  'a[href^="mailto:" i]',
  'a[href^="tel:" i]',
  "[data-sensitive]",
  "[data-private]",
].join(",");

// Return [start, end] pairs for text that looks private. Prefer hiding too much.
// Names, addresses and other free text cannot be recognized reliably.
// This function also runs inside the page, so it cannot use anything outside it.
export function findPrivate(value: string) {
  const found: [number, number][] = [];
  const add = (pattern: RegExp, accept?: (s: string) => boolean) => {
    for (const m of value.matchAll(pattern)) {
      // A first capture group marks a label that can stay visible.
      const start = m.index + (m[1]?.length ?? 0);
      const text = value.slice(start, m.index + m[0].length);
      if (!accept || accept(text)) found.push([start, start + text.length]);
    }
  };
  const digits = (s: string) => s.replace(/\D/g, "");
  add(/[\p{L}\p{N}._%+'-]{1,64}@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu);

  // Card numbers. A neighboring order number or security code must not hide one.
  for (const run of value.matchAll(/\d(?:[\s.\u2010-\u2015-]?\d){12,63}/g)) {
    const at = [...run[0].matchAll(/\d/g)].map((m) => m.index);
    const edge = (i: number) =>
      i === 0 || i === at.length || at[i] - at[i - 1] > 1;
    for (let from = 0; from + 13 <= at.length; from++) {
      if (!edge(from) || !/[2-6]/.test(run[0][at[from]])) continue;
      for (let size = Math.min(19, at.length - from); size >= 13; size--) {
        if (!edge(from + size)) continue;
        let sum = 0;
        for (let i = 0; i < size; i++) {
          let n = Number(run[0][at[from + size - 1 - i]]);
          if (i % 2) n = n > 4 ? n * 2 - 9 : n * 2;
          sum += n;
        }
        if (sum % 10) continue;
        found.push([run.index + at[from], run.index + at[from + size - 1] + 1]);
        break;
      }
    }
  }

  add(/\+\d(?:[\s().\u2010-\u2015-]{0,2}\d){7,14}(?!\d)/g);
  add(
    /(?<![\p{L}\p{N}.])(?:\(\d{2,5}\)|\d{2,5})(?:[ \u00a0./\u2010-\u2015-]{1,2}\d{2,4}){2,4}(?![\p{L}\p{N}])/gu,
    (s) => {
      const n = digits(s).length;
      return n >= 10 && n <= 15 && !/^\d{4}([-/.])\d\d\1\d\d\b/.test(s);
    },
  );

  add(/\beyJ[\w-]{8,}\.[\w-]+(?:\.[\w-]*)?/g);
  add(
    /\b(?:sk|pk|rk|whsec|gh[a-z]|github_pat|glpat|npm|xox[a-z]|hf|shpat)[-_][\w-]{12,}/g,
  );
  add(/\b(?:AKIA|ASIA|AIza)[\w-]{12,}/g);
  add(/(\b(?:Bearer|Basic)\s+)[\w.~+/=-]{8,}/gi);
  add(
    /(\b(?:password|passcode|passphrase|secret|(?:api|access|private|secret)[ _-]?key|(?:access|refresh|auth|api)?[ _-]?token)\s*[:=]\s*)\S{4,}/gi,
    (s) => /[^a-z.,;]/i.test(s),
  );
  // Long opaque values such as session identifiers and hashes.
  add(/[\w-]{32,}/g, (s) => /\d/.test(s) && /[a-z]/i.test(s));
  return found;
}
export function hidePrivate(value: string) {
  let out = "",
    end = 0;
  for (const [from, to] of findPrivate(value).sort((a, b) => a[0] - b[0])) {
    if (to <= end) continue;
    if (from >= end) out += value.slice(end, from) + "[hidden]";
    end = to;
  }
  return out + value.slice(end);
}

// Paint over private text with a highlight, which cannot change the layout.
// Returns how many matches the current highlight does not cover.
function paintPrivate(find: typeof findPrivate, mode: "add" | "check") {
  const name = "frontend-chaos-private";
  const key = Symbol.for(name);
  type State = {
    sheet: CSSStyleSheet;
    roots: Set<Document | ShadowRoot>;
    marked: Set<Element>;
    covered: Map<Text, [number, number][]>;
  };
  const store = window as unknown as Record<symbol, State | undefined>;
  const matches = new Map<Text, [number, number][]>();
  const roots: (Document | ShadowRoot)[] = [document];
  const displays = new Map<Element, boolean>();
  const inline = (el: Element) => {
    let value = displays.get(el);
    if (value === undefined)
      displays.set(
        el,
        (value = /^(inline|contents|ruby)/.test(getComputedStyle(el).display)),
      );
    return value;
  };
  const scan = (parts: { node?: Text; text: string }[]) => {
    let at = 0;
    const text = parts.map((p) => p.text).join("");
    const found = find(text);
    if (!found.length) return;
    for (const { node, text: part } of parts) {
      for (const [from, to] of found) {
        const start = Math.max(from - at, 0),
          end = Math.min(to - at, part.length);
        if (!node || start >= end) continue;
        const list = matches.get(node) ?? [];
        list.push([start, end]);
        matches.set(node, list);
      }
      at += part.length;
    }
  };
  const closed = (
    window as unknown as Record<
      symbol,
      WeakMap<Element, ShadowRoot> | undefined
    >
  )[Symbol.for("frontend-chaos.closed-roots")];
  for (const root of roots) {
    const blocks = new Map<Element | null, { node?: Text; text: string }[]>();
    let previous: Element | null | undefined;
    const walker = document.createTreeWalker(
      root,
      NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
    );
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node instanceof Element) {
        const inner = node.shadowRoot ?? closed?.get(node);
        if (inner) roots.push(inner);
        if (node.tagName === "BR") previous = undefined;
        continue;
      }
      const parent = node.parentElement;
      if (parent && /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(parent.tagName))
        continue;
      const text = node as Text;
      let block = parent;
      while (block && inline(block)) block = block.parentElement;
      const parts = blocks.get(block) ?? [];
      if (previous !== block && parts.length) parts.push({ text: "\n" });
      previous = block;
      parts.push({ node: text, text: text.data });
      blocks.set(block, parts);
      // A neighbor in another element can disguise a value, so check both ways.
      scan([{ node: text, text: text.data }]);
    }
    for (const parts of blocks.values()) if (parts.length > 1) scan(parts);
  }
  if (mode === "check") {
    const covered = store[key]?.covered;
    return [...matches].filter(([node, ranges]) =>
      ranges.some(
        ([from, to]) =>
          !covered?.get(node)?.some(([a, b]) => a <= from && b >= to),
      ),
    ).length;
  }
  if (!matches.size) return 0;
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(
    `::highlight(${name}){color:#f0f!important;background-color:#f0f!important;-webkit-text-fill-color:#f0f!important;-webkit-text-stroke:0 #f0f!important;text-decoration:none!important}` +
      // Shadows and SVG paint ignore highlights.
      `[data-${name}]{text-shadow:none!important;fill:#f0f!important;stroke:#f0f!important;transition:none!important}`,
  );
  const ranges: Range[] = [];
  const state: State = {
    sheet,
    roots: new Set(roots),
    marked: new Set(),
    covered: matches,
  };
  store[key] = state;
  for (const root of roots)
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
  for (const [node, list] of matches) {
    const parent = node.parentElement;
    if (
      parent &&
      (parent instanceof SVGElement ||
        getComputedStyle(parent).textShadow !== "none")
    ) {
      parent.setAttribute("data-" + name, "");
      state.marked.add(parent);
    }
    for (const [from, to] of list) {
      const range = new Range();
      range.setStart(node, from);
      range.setEnd(node, to);
      ranges.push(range);
    }
  }
  CSS.highlights.set(name, new Highlight(...ranges));
  return 0;
}
function clearPrivate() {
  const name = "frontend-chaos-private";
  const store = window as unknown as Record<
    symbol,
    | {
        sheet: CSSStyleSheet;
        roots: Set<Document | ShadowRoot>;
        marked: Set<Element>;
      }
    | undefined
  >;
  const state = store[Symbol.for(name)];
  if (!state) return;
  CSS.highlights.delete(name);
  for (const root of state.roots)
    root.adoptedStyleSheets = root.adoptedStyleSheets.filter(
      (s) => s !== state.sheet,
    );
  for (const el of state.marked) el.removeAttribute("data-" + name);
  delete store[Symbol.for(name)];
}

// Every rendered page image goes through here. Throw instead of saving one that
// may show text the masks missed.
export async function maskedScreenshot(
  page: Page,
  selectors: string[],
  options: PageScreenshotOptions = {},
) {
  const required = selectors.map((s) => page.locator(s));
  const present = async (message: string) => {
    for (const locator of required)
      if (!(await locator.count())) throw Error(message);
  };
  await present("Missing screenshot mask");
  const paint = async (mode: "add" | "check") => {
    const missed = await Promise.all(
      page
        .frames()
        .map((frame) =>
          frame.evaluate<number>(
            `(${paintPrivate.toString()})(${findPrivate.toString()},"${mode}")`,
          ),
        ),
    );
    return missed.reduce((a, b) => a + b, 0);
  };
  const clear = () =>
    Promise.all(
      page
        .frames()
        .map((frame) => frame.evaluate(clearPrivate).catch(() => {})),
    );
  // A page can render new text while the image is taken. Try again, then give up.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await paint("add");
      const bytes = await page.screenshot({
        ...options,
        mask: [...required, page.locator(privateElements)],
      });
      await present("Screenshot mask disappeared");
      if (!(await paint("check"))) return bytes;
    } finally {
      await clear();
    }
  }
  throw Error("Private text kept changing during the screenshot");
}
