export { errorLines, isEmptyState, readNotice } from "./notice.js";
export type ViewportReason =
  | "no-scroller"
  | "clipping-ancestor"
  | "offscreen-scroller"
  | "beyond-scroll-range"
  | "positioned"
  | "transformed";
export type Issue = {
  evidence?: {
    area: string;
    rect?: { x: number; y: number; w: number; h: number };
    fresh: boolean;
    ellipsis: boolean;
    intentional?: string;
  };
  location?: string;
  viewportReason?: ViewportReason;
  severity: "error" | "warning";
  group: string;
  kind: string;
  target: string;
  pixels?: number;
  with?: string;
};
// Self-contained so Playwright and the extension run the same checks.
export function stress(input: Element | string, mode: string) {
  const root =
    typeof input === "string" ? document.querySelector(input) : input;
  if (!root) throw Error("Missing target");
  const modes =
    mode === "combined"
      ? ["expand", "unicode", "zoom", "rtl"]
      : mode === "chaos"
        ? ["expand", "rtl", "images", "zoom", "numbers"]
        : [mode];
  if (root instanceof HTMLElement) {
    if (mode === "narrow") root.style.maxWidth = "320px";
    if (mode === "short") {
      root.style.maxHeight = "360px";
      root.style.overflowY = "auto";
    }
  }
  if (mode === "tags" || mode === "dense") {
    const candidates =
      mode === "tags"
        ? "[data-chaos-tag],.tag,[data-tag]"
        : '[data-chaos-row],li,tr,[role="row"]';
    const node = root.querySelector(candidates);
    if (node && !node.querySelector("script,iframe,object,embed,form")) {
      for (let i = 0; i < (mode === "dense" ? 40 : 12); i++) {
        const copy = node.cloneNode(true) as Element;
        for (const child of [copy, ...copy.querySelectorAll("*")])
          child.removeAttribute("id");
        node.after(copy);
      }
    }
  }
  const scope = [root, ...root.querySelectorAll("*")];
  if (modes.includes("rtl")) root.setAttribute("dir", "rtl");
  if (modes.includes("images"))
    for (const el of scope.filter((e) => e.tagName === "IMG")) {
      el.removeAttribute("srcset");
      el.setAttribute("src", "data:image/png;base64,AA==");
    }
  if (modes.includes("zoom")) {
    const sizes = scope.map((el) => parseFloat(getComputedStyle(el).fontSize));
    scope.forEach(
      (el, i) =>
        el instanceof HTMLElement &&
        el.style.setProperty("font-size", 2 * sizes[i] + "px", "important"),
    );
  }
  // Controls keep the names they had before the text changed.
  const originals = ((
    window as unknown as Record<
      symbol,
      WeakMap<Node, { before: string; after: string }> | undefined
    >
  )[Symbol.for("frontend-chaos.original-text")] ??= new WeakMap());
  for (const el of scope) {
    if (el.closest("script,style,textarea,svg,noscript,template")) continue;
    for (const n of el.childNodes) {
      if (!(n instanceof Text) || !n.data.trim()) continue;
      const before = n.data;
      if (modes.includes("expand")) {
        const text = n.data.trim();
        const words = text.split(/\s+/u);
        let extra = words[0];
        for (
          let i = 1;
          i < words.length && extra.length < text.length * 0.6;
          i++
        )
          extra += " " + words[i];
        n.data =
          n.data.trimEnd() +
          " " +
          extra +
          n.data.slice(n.data.trimEnd().length);
      }
      if (modes.includes("numbers"))
        n.data = n.data.replace(/\d[\d,.]*/g, "999,999,999.99");
      if (modes.includes("tokens")) n.data = "0123456789abcdef".repeat(8);
      if (modes.includes("unicode")) n.data += " 東京 • القاهرة • İzmir 🧭";
      if (modes.includes("names")) n.data = "Alexandria".repeat(8);
      if (modes.includes("empty")) n.data = "";
      originals.set(n, { before, after: n.data });
    }
  }
  return true;
}

export function inspect(
  input: Element | string,
  collect: boolean | "stress" | null = false,
) {
  const root =
    typeof input === "string" ? document.querySelector(input) : input;
  if (!root) throw Error("Missing target");
  const issues: Issue[] = [];
  const nodes: Element[] = [];
  const label = (el: Element) =>
    el.id
      ? "#" + el.id
      : el.tagName.toLowerCase() +
        [...el.classList]
          .slice(0, 2)
          .map((c) => "." + c)
          .join("");
  // Structural paths help locate a group without printing text, class names or IDs.
  const paths = new WeakMap<Element, string>();
  function location(el: Element): string {
    if (el === root || !el.parentElement) return ":scope";
    const known = paths.get(el);
    if (known) return known;
    const path =
      location(el.parentElement) +
      " > :nth-child(" +
      (Array.prototype.indexOf.call(el.parentElement.children, el) + 1) +
      ")";
    paths.set(el, path);
    return path;
  }
  // Only scan reports request this metadata. Never persist page text or attributes.
  const before = collect
    ? (window as unknown as Record<symbol, Map<Element, number>>)[
        Symbol.for("frontend-chaos.clip-snapshot")
      ]
    : undefined;
  if (collect === "stress" && !before)
    throw Error("Page replaced during stress");
  const evidence = (el: Element, kind: string) => {
    const parts: string[] = [];
    for (
      let node: Element | null = el;
      node && node !== root;
      node = node.parentElement
    ) {
      const tag = node.localName;
      if (
        node !== el &&
        !/^(main|nav|header|footer|aside|form|section|article|dialog|table|tr|td|li|button|a)$/.test(
          tag,
        )
      )
        continue;
      const name =
        /^(main|nav|header|footer|aside|form|section|article|dialog|table|tr|td|li|button|a|img|input|select|textarea|label|h[1-6]|p)$/.test(
          tag,
        )
          ? tag
          : "container";
      const names: Record<string, string> = {
        tr: "row",
        td: "cell",
        a: "link",
        nav: "navigation",
        li: "item",
        img: "image",
      };
      let ordinal = 1;
      for (
        let sib = node.previousElementSibling;
        sib;
        sib = sib.previousElementSibling
      )
        if (sib.localName === tag) ordinal++;
      parts.unshift((names[name] ?? name) + (ordinal > 1 ? " " + ordinal : ""));
    }
    const b = el.getBoundingClientRect();
    const x = Math.max(0, b.left),
      y = Math.max(0, b.top);
    const w = Math.min(innerWidth, b.right) - x,
      h = Math.min(innerHeight, b.bottom) - y;
    const bit = kind === "clipped" ? 1 : kind === "vertical-clip" ? 2 : 0;
    const old = before?.get(el);
    return {
      area: parts.join(" › ") || "page",
      intentional: el.closest(
        '[inert],[role="tabpanel"][hidden],[role="menu"][data-state="closed"],[role="dialog"][data-state="closed"]',
      )
        ? "inactive panel"
        : el.matches('a[href^="#"]') &&
            ((b.width <= 1 && b.height <= 1) || b.bottom <= 0) &&
            kind === "outside-viewport"
          ? "focus-only link"
          : bit &&
              getComputedStyle(el).textOverflow === "ellipsis" &&
              !el.matches(
                'button,input,select,textarea,[role="button"],[contenteditable=true]',
              ) &&
              !el.querySelector(
                'button,input,select,textarea,a[href],[tabindex],[role="button"]',
              ) &&
              getComputedStyle(el).whiteSpace === "nowrap" &&
              kind === "clipped"
            ? "intentional ellipsis candidate"
            : bit &&
                el.querySelector("img,svg") &&
                !el.querySelector("button,input,a[href]") &&
                !el.textContent?.trim() &&
                b.width === b.height &&
                getComputedStyle(el).borderRadius === "50%"
              ? "decorative crop"
              : undefined,
      fresh: !!bit && old !== undefined && !(old & bit),
      ellipsis:
        kind === "clipped" && getComputedStyle(el).textOverflow === "ellipsis",
      rect: w > 0 && h > 0 ? { x, y, w, h } : undefined,
    };
  };
  const add = (kind: string, el: Element, more: Partial<Issue> = {}) => {
    nodes.push(el);
    const severity =
      kind === "outside-viewport" || kind === "overlap" ? "warning" : "error";
    issues.push({
      kind,
      location: location(el),
      target: label(el),
      severity,
      group: "",
      ...(collect ? { evidence: evidence(el, kind) } : {}),
      ...more,
    });
  };
  // A wide table can extend beyond the viewport inside a visible scroll
  // container. Only exclude the part the user can actually scroll to.
  const viewportReason = (
    el: Element,
    box: DOMRect,
  ): ViewportReason | undefined => {
    for (let node: Element | null = el; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (node !== el) {
        if (node === document.body || node === document.documentElement)
          return "no-scroller";
        if (style.overflowX === "hidden" || style.overflowX === "clip")
          return "clipping-ancestor";
        if (
          (style.overflowX === "auto" || style.overflowX === "scroll") &&
          node.clientWidth &&
          node.scrollWidth > node.clientWidth + 1
        ) {
          const bounds = node.getBoundingClientRect();
          if (bounds.left < -1 || bounds.right > innerWidth + 1)
            return "offscreen-scroller";
          const start = bounds.left + node.clientLeft;
          const range = node.scrollWidth - node.clientWidth;
          const min = style.direction === "rtl" ? -range : 0;
          const max = min + range;
          return box.left + node.scrollLeft >= start + min - 1 &&
            box.right + node.scrollLeft <= start + node.clientWidth + max + 1
            ? undefined
            : "beyond-scroll-range";
        }
      }
      // Positioned descendants can escape the scroll container.
      if (["fixed", "absolute", "sticky"].includes(style.position))
        return "positioned";
      if (style.transform !== "none") return "transformed";
    }
    return "no-scroller";
  };
  // Only suppress a non-interactive form proxy when its visible peer exists.
  function formProxy(el: Element, style: CSSStyleDeclaration) {
    if (
      !(el instanceof HTMLInputElement) ||
      !el.form ||
      !["checkbox", "radio"].includes(el.type) ||
      el.getAttribute("aria-hidden") !== "true" ||
      el.tabIndex !== -1 ||
      style.opacity !== "0" ||
      style.pointerEvents !== "none"
    )
      return false;
    const roles = el.type === "radio" ? ["radio"] : ["checkbox", "switch"];
    const candidates = [
      el.previousElementSibling,
      el.nextElementSibling,
      el.parentElement,
    ];
    return candidates.some((peer) => {
      if (
        !peer ||
        !roles.includes(peer.getAttribute("role") ?? "") ||
        peer.closest('[aria-hidden="true"],[inert]') ||
        peer.closest("form") !== el.form
      )
        return false;
      const b = peer.getBoundingClientRect();
      return (
        b.width > 0 &&
        b.height > 0 &&
        peer.checkVisibility({
          checkOpacity: true,
          checkVisibilityCSS: true,
        }) &&
        (peer.matches("button") || (peer as HTMLElement).tabIndex >= 0)
      );
    });
  }
  const all = [root, ...root.querySelectorAll("*")];
  for (const el of all) {
    const style = getComputedStyle(el),
      box = el.getBoundingClientRect();
    if (el instanceof HTMLImageElement && el.complete && !el.naturalWidth)
      add("broken-image", el);
    if (
      el.matches("a[href],button,input,select,textarea") &&
      // display:none (including a hidden parent) has no layout rectangles.
      // A rendered zero-size control still has a rectangle and must be reported.
      el.getClientRects().length > 0 &&
      (style.visibility === "hidden" ||
        style.opacity === "0" ||
        !box.width ||
        !box.height) &&
      !formProxy(el, style)
    )
      add("invisible-control", el);
    if (!box.width || !box.height) continue;
    // Single-line text controls scroll their value internally, even when
    // Chromium reports overflow: clip. Still inspect their outer bounds.
    const scrollsValue =
      el instanceof HTMLInputElement &&
      ["text", "search", "email", "url", "tel", "password", "number"].includes(
        el.type,
      );
    if (
      !scrollsValue &&
      el.clientWidth &&
      el.scrollWidth > el.clientWidth + 1 &&
      !["scroll", "auto"].includes(style.overflowX)
    )
      add(
        ["hidden", "clip"].includes(style.overflowX) ? "clipped" : "overflow",
        el,
        { pixels: el.scrollWidth - el.clientWidth },
      );
    if (
      el.clientHeight &&
      el.scrollHeight > el.clientHeight + 1 &&
      ["hidden", "clip"].includes(style.overflowY)
    )
      add("vertical-clip", el, { pixels: el.scrollHeight - el.clientHeight });
    if (box.right > innerWidth + 1 || box.left < -1) {
      const reason = viewportReason(el, box);
      if (reason) add("outside-viewport", el, { viewportReason: reason });
    }
    const controls = [...el.children]
      .filter((c) => c.matches("button,input,a[href],select,textarea"))
      .slice(0, 60);
    for (let i = 0; i < controls.length; i++)
      for (const other of controls.slice(i + 1)) {
        const a = controls[i].getBoundingClientRect(),
          b = other.getBoundingClientRect();
        if (
          Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
          Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1
        )
          add("overlap", controls[i], { with: label(other) });
      }
  }
  // Attribute propagated horizontal overflow to the deepest affected branch.
  // Keep siblings independent and leave each raw measurement available.
  const horizontal = new Map<Element, number>();
  const groups = new Map<Element, string>();
  const overflow = (i: Issue) =>
    i.kind === "overflow" ||
    i.kind === "clipped" ||
    i.kind === "outside-viewport";
  for (const [n, i] of issues.entries())
    if (overflow(i) && !horizontal.has(nodes[n])) horizontal.set(nodes[n], n);
  for (const [el, n] of [...horizontal].reverse()) {
    const child = [...el.children].find((c) => groups.has(c));
    groups.set(
      el,
      (child && issues[n].kind === "overflow"
        ? groups.get(child)
        : undefined) ?? "x" + n,
    );
  }
  for (const [n, i] of issues.entries()) {
    const el = nodes[n];
    const parent = el.parentElement;
    if (
      i.kind === "outside-viewport" &&
      horizontal.get(el) === n &&
      parent &&
      groups.has(parent)
    )
      groups.set(el, groups.get(parent)!);
    i.group = overflow(i) ? groups.get(el)! : "issue" + n;
  }
  return issues;
}

export function summarize(issues: Issue[]) {
  const buckets = new Map<string, Issue[]>();
  for (const item of issues) {
    const list = buckets.get(item.group) ?? [];
    list.push(item);
    buckets.set(item.group, list);
  }
  const hints: Record<string, string> = {
    overflow:
      "Check intrinsic widths. Try min-width: 0 on flex or grid children and overflow-wrap: anywhere on long labels.",
    clipped:
      "Check constrained widths and wrapping. Preserve readable text and native control semantics.",
    "outside-viewport":
      "Check the nearest container width and positioning. Verify whether off-screen placement is intentional.",
    "vertical-clip": "Check fixed heights and line height with larger fonts.",
    "broken-image": "Check the image response and fallback.",
    "invisible-control":
      "Check visibility and dimensions before changing an intentionally hidden control.",
    overlap: "Check sibling spacing, wrapping and stacking at this viewport.",
  };
  const groups = Array.from(buckets, ([id, items]) => {
    const cause =
      items.filter((i) => i.severity === "error").at(-1) ?? items[0];
    return {
      id,
      kind: cause.kind,
      target: cause.target,
      severity: cause.severity,
      count: items.length,
      hint: hints[cause.kind] ?? "Inspect this element visually.",
    };
  });
  const errors = issues.filter((i) => i.severity === "error").length;
  const viewport = issues.filter((i) => i.kind === "outside-viewport");
  const reasons: Partial<Record<ViewportReason | "unknown", number>> = {};
  for (const item of viewport) {
    const key = item.viewportReason ?? "unknown";
    reasons[key] = (reasons[key] ?? 0) + 1;
  }
  return {
    errors,
    warnings: issues.length - errors,
    groups,
    ...(viewport.length
      ? {
          viewport: {
            count: viewport.length,
            groups: new Set(viewport.map((i) => i.group)).size,
            reasons,
          },
        }
      : {}),
  };
}
export { measureControls } from "./controls.js";
