import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Browser } from "playwright";
import { open, unsure, type Outcome, type Visit } from "./interact.js";
import type { ProjectConfig } from "./project.js";

const nameRules = [
  "aria-command-name",
  "aria-input-field-name",
  "aria-toggle-field-name",
  "button-name",
  "image-alt",
  "input-button-name",
  "input-image-alt",
  "label",
  "link-name",
  "select-name",
];
let source: string | undefined;
// Loaded on first use, because it is large and most commands never need it.
const axeSource = () =>
  (source ??= readFileSync(
    createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
    "utf8",
  ));
type Finding = { rule: string; key: string; text: string };
// Runs in the page. Page text is never part of a finding.
async function findProblems(rules: string[]): Promise<Finding[]> {
  type Node = {
    element?: Element;
    target: unknown[];
    any: { data?: Record<string, unknown> | null }[];
  };
  const { axe } = window as unknown as {
    axe: {
      run(
        context: Document,
        options: object,
      ): Promise<{ violations: { id: string; nodes: Node[] }[] }>;
    };
  };
  const nameOf = (
    window as unknown as Record<symbol, ((e: Element) => string) | undefined>
  )[Symbol.for("frontend-chaos.control-name")];
  // Text that is still fading in has the wrong color for a moment.
  for (const a of document.getAnimations())
    try {
      a.finish();
    } catch {}
  const { violations } = await axe.run(document, {
    runOnly: { type: "rule", values: rules },
    resultTypes: ["violations"],
    elementRef: true,
    iframes: false,
  });
  return violations.flatMap(({ id, nodes }) =>
    nodes.map(({ element, target, any }) => {
      const tag = element?.localName ?? "element";
      const data = any[0]?.data;
      return {
        rule: id,
        key: id + " " + JSON.stringify(target),
        text:
          id === "color-contrast" && data
            ? tag +
              " " +
              data.fgColor +
              " on " +
              data.bgColor +
              " has contrast " +
              data.contrastRatio +
              ", needs " +
              String(data.expectedContrastRatio).replace(":1", "")
            : tag === "img"
              ? "an image"
              : ((element && nameOf?.(element)) ?? tag),
      };
    }),
  );
}
// Elements that react to a click but that the Tab key never reaches.
function mouseOnly(): Finding[] {
  const w = window as unknown as Record<symbol, unknown>;
  const clicked = w[Symbol.for("frontend-chaos.clicked")] as
    WeakSet<Element> | undefined;
  const nameOf = w[Symbol.for("frontend-chaos.control-name")] as
    ((e: Element) => string) | undefined;
  const reachable =
    'a[href],button,input,select,textarea,summary,label,iframe,audio,video,[tabindex],[contenteditable],[role="option"],[role="menuitem"],[role="treeitem"],[role="gridcell"],[aria-hidden="true"]';
  // Frameworks keep one listener for the whole page.
  const handled = (e: Element) =>
    clicked?.has(e) ||
    !!(e as HTMLElement).onclick ||
    Object.keys(e).some((k) => {
      const value = (e as unknown as Record<string, unknown>)[k];
      return k.startsWith("__reactProps$")
        ? typeof (value as { onClick?: unknown })?.onClick === "function"
        : k === "__click" || k === "$$click";
    });
  return [...document.body.querySelectorAll<HTMLElement>("*")]
    .filter(
      (e) =>
        getComputedStyle(e).cursor === "pointer" &&
        handled(e) &&
        !e.closest(reachable) &&
        !e.querySelector(reachable) &&
        !!e.innerText?.trim() &&
        e.innerText.length <= 200 &&
        e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }),
    )
    .map((e) => {
      const parts: number[] = [];
      for (let p: Element | null = e; p?.parentElement; p = p.parentElement)
        parts.unshift([...p.parentElement.children].indexOf(p));
      return {
        rule: "mouse-only",
        key: "mouse-only " + parts.join(),
        text: nameOf?.(e) ?? e.localName,
      };
    });
}
// Labels and contrast on the loaded page. Undefined means it did not load.
export async function checkAccessibility(
  browser: Browser,
  project: ProjectConfig,
  visit: Visit,
): Promise<
  { names: Outcome; contrast: Outcome; keyboard: Outcome } | undefined
> {
  const run = async () => {
    const page = await open(browser, project, visit, true);
    if (!page) return;
    try {
      await page.evaluate(axeSource());
      return [
        ...(await page.evaluate(findProblems, [
          ...nameRules,
          "color-contrast",
        ])),
        ...(await page.evaluate(mouseOnly)),
      ];
    } finally {
      await page.close().catch(() => {});
    }
  };
  const first = await run();
  if (!first) return;
  const second = first.length ? await run() : [];
  type Group = "names" | "color-contrast" | "mouse-only";
  const groupOf = (f: Finding): Group =>
    f.rule === "color-contrast" || f.rule === "mouse-only" ? f.rule : "names";
  const judge = (group: Group, reason: string, next: string): Outcome => {
    const found = first.filter((f) => groupOf(f) === group);
    if (!found.length) return { status: "passed" };
    const both = found.filter((f) => second?.some((s) => s.key === f.key));
    if (!both.length)
      return unsure("It was found once and not the second time. " + reason);
    const kinds = [...new Set(both.map((f) => f.text))];
    return {
      status: "broke",
      reason:
        reason +
        " in " +
        both.length +
        (both.length === 1 ? " place" : " places") +
        " · " +
        kinds.slice(0, 3).join(" · ") +
        (kinds.length > 3 ? " · and more" : "") +
        ". Repeated 2 of 2",
      next,
    };
  };
  return {
    names: judge(
      "names",
      "A screen reader cannot name a control or an image",
      "Add a label, visible text or alt text. Use an empty alt for a decorative image.",
    ),
    contrast: judge(
      "color-contrast",
      "Text is hard to read against its background",
      "Use a darker or lighter color for the text or its background.",
    ),
    keyboard: judge(
      "mouse-only",
      "Something that can be clicked cannot be reached with the keyboard",
      "Use a button or a link instead.",
    ),
  };
}
