import type { ScanInput } from "@frontend-chaos/core";
import type { Row } from "./scan.js";
import { stress } from "@frontend-chaos/playwright";

// Runs inside the ready document. Cross-origin stylesheets may be opaque.
export function mediaWidths() {
  const points = new Set<number>();
  function walk(rules: CSSRuleList) {
    for (const rule of rules) {
      if (rule instanceof CSSMediaRule) {
        for (const condition of rule.conditionText.matchAll(
          /\((?:min-|max-)?width\s*(?::|[<>]=?|=)\s*(\d+(?:\.\d+)?)(px|em|rem)\s*\)/gi,
        )) {
          const value = Math.round(
            Number(condition[1]) *
              (condition[2].toLowerCase() === "px" ? 1 : 16),
          );
          if (value >= 241 && value <= 1920) points.add(value);
        }
      }
      if (rule instanceof CSSGroupingRule) walk(rule.cssRules);
    }
  }
  for (const sheet of [
    ...document.styleSheets,
    ...document.adoptedStyleSheets,
  ]) {
    try {
      walk(sheet.cssRules);
    } catch {
      continue;
    }
  }
  return [...points].sort((a, b) => a - b);
}

export function boundaries(points: number[]) {
  // Sample each transition first, then its neighbors. Bound work on CSS-heavy sites.
  const chosen = points.slice(0, 8);
  return [
    ...new Set([
      ...chosen,
      ...chosen.map((w) => w - 1),
      ...chosen.map((w) => w + 1),
    ]),
  ].slice(0, 18);
}

// Self-contained so the saved Playwright test uses exactly the scan's geometry.
export function measureControls() {
  const controls = document.querySelectorAll(
    'button,input,select,textarea,[role="button"],[role="checkbox"],[role="switch"],[role="radio"],a[href]',
  );
  const errors: string[] = [];
  const counts: Record<string, number> = {};
  for (const el of controls) {
    const rect = el.getBoundingClientRect();
    if (
      !rect.width ||
      !rect.height ||
      el.closest('[aria-hidden="true"],[inert]') ||
      !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
    )
      continue;
    const kind = el.matches("button,input,select,textarea,a")
      ? el.localName
      : "control";
    counts[kind] = (counts[kind] ?? 0) + 1;
    const name = kind + " " + counts[kind];
    let x = rect.left,
      y = rect.top;
    let clipped = false;
    for (let p = el.parentElement; p; p = p.parentElement) {
      const style = getComputedStyle(p),
        box = p.getBoundingClientRect();
      for (const axis of ["x", "y"] as const) {
        const horizontal = axis === "x";
        const mode = horizontal ? style.overflowX : style.overflowY;
        if (mode === "visible") continue;
        const start = horizontal
          ? box.left + p.clientLeft
          : box.top + p.clientTop;
        const size = horizontal ? p.clientWidth : p.clientHeight;
        if (!size) continue;
        const pos = horizontal ? x : y,
          span = horizontal ? rect.width : rect.height;
        const scroll = mode === "auto" || mode === "scroll";
        const range = scroll
          ? Math.max(0, (horizontal ? p.scrollWidth : p.scrollHeight) - size)
          : 0;
        const offset = horizontal ? p.scrollLeft : p.scrollTop;
        const min = horizontal && style.direction === "rtl" ? -range : 0;
        if (
          pos + offset < start + min - 1 ||
          pos + offset + span > start + size + min + range + 1 ||
          span > size + 1
        )
          clipped = true;
        if (scroll) {
          const adjusted = Math.max(start, Math.min(pos, start + size - span));
          if (horizontal) x = adjusted;
          else y = adjusted;
        }
      }
    }
    if (clipped || x < -1 || x + rect.width > innerWidth + 1)
      errors.push(name + " outside reachable bounds");
    if (
      el.matches(":disabled") ||
      getComputedStyle(el).pointerEvents === "none"
    )
      continue;
    const mid = rect.top + rect.height / 2;
    if (mid < 0 || mid >= innerHeight) continue;
    for (const fraction of [0.1, 0.5, 0.9]) {
      const at = rect.left + rect.width * fraction;
      if (at < 0 || at >= innerWidth) continue;
      const hit = document.elementFromPoint(at, mid);
      if (
        hit &&
        !el.contains(hit) &&
        !hit.contains(el) &&
        !hit.closest("label")?.contains(el)
      ) {
        errors.push(
          name + " covered at " + Math.round(at) + "," + Math.round(mid),
        );
        break;
      }
    }
  }
  return { counts, errors };
}

export function geometrySpec(
  rows: Row[],
  input: ScanInput,
  origin: string,
  session: boolean,
) {
  const cases = rows
    .filter(
      (r) =>
        r.geometry &&
        r.status !== "incomplete" &&
        Object.keys(r.geometry.counts).length,
    )
    .map((r) => ({
      name: r.name,
      width: r.width,
      mode: r.mode,
      counts: r.geometry!.counts,
    }));
  if (!cases.length) return;
  // No page-provided code, text, cookies, storage filenames or credentials.
  const path = input.path.includes("?")
    ? "process.env.CHAOS_PATH"
    : JSON.stringify(input.path);
  return `// Run from the project root. Review local route and selectors before sharing.
import { test, expect } from "@playwright/test";
import { createLocalPage, readProject } from "frontend-chaos/project";
const measureControls = ${measureControls.toString()};
const stress = ${stress.toString()};
const cases = ${JSON.stringify(cases, null, 2)};
for (const check of cases) test(check.name + " control geometry",async ({browser})=>{
 const config = readProject() ?? {origin:${JSON.stringify(origin)}};
 const path = ${path};
 if (!path || !path.startsWith("/") || new URL(path,config.origin).origin !== new URL(config.origin).origin) throw Error("Set CHAOS_PATH to the original local route");
 ${session ? "config.storageState=process.env.CHAOS_STORAGE_STATE ?? " + (input.auth ? '".frontend-chaos/session/state.json"' : "config.storageState") + '; if(!config.storageState)throw Error("Set CHAOS_STORAGE_STATE to the local test session");' : "delete config.storageState;"}
 const page=await createLocalPage(browser,config);
 try {
 page.setDefaultTimeout(${input.timeoutMs ?? 15000});
 await page.setViewportSize({width:check.width,height:800});
 const response=await page.goto(new URL(path,config.origin).href,{waitUntil:"domcontentloaded"});
 expect(response?.ok()).toBe(true);
 await page.locator(${JSON.stringify(input.ready ?? "body")}).first().waitFor({state:"visible"});
 expect(new URL(page.url()).pathname).toBe(new URL(path,config.origin).pathname);
 const settle=()=>page.evaluate(async()=>{await document.fonts.ready;await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))});
 await settle();
 if(check.mode){await page.locator("body").evaluate(stress,check.mode);await settle()}
 const result=await page.evaluate(measureControls);
 for(const [kind,n] of Object.entries(check.counts))expect(result.counts[kind]??0,kind+" disappeared").toBeGreaterThanOrEqual(n);
 expect(result.errors).toEqual([]);
 } finally {await page.context().close()}
});
`;
}
