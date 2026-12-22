// Serialized into the browser, including standalone exports. Never persist page text.
export function measureControls() {
  const selector =
    'button,input,select,textarea,[role="button"],[role="checkbox"],[role="switch"],[role="radio"],[role="menuitem"],[role="tab"],[role="combobox"],a[href],summary,[contenteditable="true"],[tabindex]:not([tabindex="-1"])';
  const counts: Record<string, number> = {},
    errors: string[] = [],
    suppressed: Record<string, number> = {},
    ids: string[] = [];
  function skip(reason: string) {
    suppressed[reason] = (suppressed[reason] ?? 0) + 1;
  }
  function label(el: Element) {
    const kind = el.matches("button,input,textarea,select,a,summary")
      ? el.localName
      : "control";
    const name =
      el.getAttribute("aria-label") ??
      el.getAttribute("title") ??
      (el instanceof HTMLInputElement
        ? el.labels?.[0]?.textContent
        : el.textContent) ??
      "";
    const safe = name.trim().replace(/\s+/g, " ");
    return /^(change status|set status|status|assignee|delete|submit|email|password|remember me|search|help|save|close|open menu|menu|more actions|cancel|next|previous|sign in|retry|edit|apply|filters|saved filters|send|new|assign|sort|refresh|skip to main content)$/i.test(
      safe,
    )
      ? safe + " (" + kind + ")"
      : kind;
  }
  function path(el: Element) {
    const parts: string[] = [];
    for (
      let p: Element | null = el;
      p && p !== document.body;
      p = p.parentElement
    ) {
      let index = 1;
      for (let s = p.previousElementSibling; s; s = s.previousElementSibling)
        index++;
      parts.unshift(":nth-child(" + index + ")");
    }
    return "body > " + parts.join(" > ");
  }
  const box = (r: DOMRect) => ({
    x: r.left,
    y: r.top,
    w: r.width,
    h: r.height,
  });
  type Box = ReturnType<typeof box>;
  type Problem = {
    id: string;
    name: string;
    selector: string;
    kind: string;
    receiver?: string;
    rect?: Box;
    blocker?: Box;
    intersection?: Box;
    geometricCoverage: number;
    sampledInterception: number;
    centerIntercepted: boolean;
    samples: number;
    visiblePercent: number;
    confidence: string;
    cause: string;
    fix: string;
    ancestor: string;
    scrolled: boolean;
    constraint?: Box;
    stack?: string[];
  };
  const problems: Problem[] = [];
  const elements = [...document.querySelectorAll(selector)];
  const visible = (e: Element) =>
    e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
    !e.closest('[aria-hidden="true"],[inert]');
  const peers = elements.filter(visible);
  const bounds = new Map(peers.map((e) => [e, e.getBoundingClientRect()]));
  const positions: Record<string, Box> = {};
  let scrollable = 0,
    evaluated = 0;
  for (const el of elements) {
    const original = bounds.get(el);
    if (!original || !original.width || !original.height) {
      skip("hidden or inactive");
      continue;
    }
    if (el.matches(':disabled,[aria-disabled="true"]')) {
      skip("disabled");
      continue;
    }
    // Skip navigation links may have full-size boxes inside a visually hidden wrapper.
    // A normal clipped container or an unrelated actionable child is still measured.
    if (el.matches('a[href^="#"]') && el.getAttribute("href")!.length > 1) {
      let hiddenWrapper = false;
      for (
        let p = el.parentElement;
        p && p !== document.body;
        p = p.parentElement
      ) {
        const s = getComputedStyle(p);
        if (
          p.offsetWidth <= 1 &&
          p.offsetHeight <= 1 &&
          (s.clip !== "auto" || s.clipPath !== "none") &&
          (s.position === "absolute" || s.position === "fixed")
        ) {
          hiddenWrapper = true;
          break;
        }
      }
      if (hiddenWrapper) {
        skip("focus-only candidate");
        continue;
      }
    }
    const css = getComputedStyle(el);
    if (
      (original.width <= 1 &&
        original.height <= 1 &&
        (css.clip !== "auto" || css.clipPath !== "none")) ||
      (el.matches('a[href^="#"]') &&
        original.bottom <= 0 &&
        css.position === "absolute")
    ) {
      skip("focus-only candidate");
      continue;
    }
    const kind = el.matches("button,input,select,textarea,a")
      ? el.localName
      : "control";
    counts[kind] = (counts[kind] ?? 0) + 1;
    const locator = path(el),
      role = el.getAttribute("role") ?? "",
      semantic =
        /^(button|checkbox|switch|radio|menuitem|tab|combobox|link|textbox|searchbox|option|slider)$/.test(
          role,
        )
          ? role
          : el instanceof HTMLInputElement
            ? el.type
            : kind,
      id = kind + "@" + semantic + "@" + locator,
      name = label(el) + " #" + counts[kind];
    ids.push(id);
    if (
      original.right > 0 &&
      original.bottom > 0 &&
      original.top < innerHeight &&
      original.left < innerWidth
    )
      positions[id] = box(original);
    const parents: Element[] = [];
    for (let p = el.parentElement; p; p = p.parentElement) parents.push(p);
    const scrollers = parents
      .filter(
        (p) =>
          p === document.scrollingElement ||
          p.scrollWidth > p.clientWidth ||
          p.scrollHeight > p.clientHeight,
      )
      .map((p) => ({ p, x: p.scrollLeft, y: p.scrollTop }));
    function clip() {
      let l = 0,
        t = 0,
        r = innerWidth,
        b = innerHeight;
      for (const p of parents) {
        const style = getComputedStyle(p),
          a = p.getBoundingClientRect();
        if (
          !p.clientWidth ||
          !p.clientHeight ||
          p === document.scrollingElement ||
          (css.position === "fixed" && style.transform === "none")
        )
          continue;
        if (style.overflowX !== "visible") {
          l = Math.max(l, a.left + p.clientLeft);
          r = Math.min(r, a.left + p.clientLeft + p.clientWidth);
        }
        if (style.overflowY !== "visible") {
          t = Math.max(t, a.top + p.clientTop);
          b = Math.min(b, a.top + p.clientTop + p.clientHeight);
        }
      }
      return { l, t, r, b };
    }
    let view = clip();
    const inside = (a: DOMRect) =>
      a.left >= view.l - 1 &&
      a.top >= view.t - 1 &&
      a.right <= view.r + 1 &&
      a.bottom <= view.b + 1;
    const outside = !inside(original);
    try {
      if (outside) {
        el.scrollIntoView({
          behavior: "instant",
          block: "center",
          inline: "nearest",
        });
        // Programmatic scrolling can move overflow:hidden containers that users cannot scroll.
        for (const { p, x, y } of scrollers) {
          const s = getComputedStyle(p);
          if (/hidden|clip/.test(s.overflowX)) p.scrollLeft = x;
          if (/hidden|clip/.test(s.overflowY)) p.scrollTop = y;
        }
        view = clip();
      }
      const rect = el.getBoundingClientRect(),
        scrolled = scrollers.some(
          ({ p, x, y }) => p.scrollLeft !== x || p.scrollTop !== y,
        );
      if (!el.isConnected || !rect.width || !rect.height) {
        skip("detached during scroll");
        continue;
      }
      evaluated++;
      const area = rect.width * rect.height;
      const visibleArea =
        Math.max(
          0,
          Math.min(rect.right, view.r) - Math.max(rect.left, view.l),
        ) *
        Math.max(0, Math.min(rect.bottom, view.b) - Math.max(rect.top, view.t));
      const blocked = new Map<Element, number>();
      let samples = 0,
        miss = 0;
      function hit(x: number, y: number, grid: boolean) {
        if (x < view.l || x >= view.r || y < view.t || y >= view.b)
          return false;
        const target = document.elementFromPoint(x, y);
        // Samples outside rounded corners cannot be pointer targets.
        if (
          target &&
          !el.contains(target) &&
          css.pointerEvents !== "none" &&
          !document.elementsFromPoint(x, y).includes(el) &&
          !el.matches("input,select") &&
          ![...document.elementsFromPoint(x, y)].some((v) => el.contains(v)) &&
          !/^(0px|0)$/.test(css.borderTopLeftRadius)
        ) {
          const radius = Math.min(
            rect.width / 2,
            rect.height / 2,
            css.borderTopLeftRadius.includes("%")
              ? (Math.min(rect.width, rect.height) *
                  parseFloat(css.borderTopLeftRadius)) /
                  100
              : parseFloat(css.borderTopLeftRadius),
          );
          const dx = Math.max(0, radius - Math.min(x - rect.x, rect.right - x)),
            dy = Math.max(0, radius - Math.min(y - rect.y, rect.bottom - y));
          if (dx * dx + dy * dy > radius * radius) return false;
        }
        if (grid) samples++;
        if (
          target &&
          (el.contains(target) ||
            target.closest("label")?.control === el ||
            target.closest("label")?.contains(el))
        )
          return false;
        // Allow decorative descendants and matching labels; nested action peers are assessed separately.
        if (target && target.contains(el) && css.pointerEvents !== "none")
          return false;
        if (grid) miss++;
        if (target) {
          const receiver = target.closest(selector) ?? target;
          blocked.set(receiver, (blocked.get(receiver) ?? 0) + 1);
        }
        return true;
      }
      let center = false;
      for (let i = 0; i < 7; i++)
        for (let j = 0; j < 7; j++) {
          const intercepted = hit(
            rect.x + (rect.width * (i + 0.5)) / 7,
            rect.y + (rect.height * (j + 0.5)) / 7,
            true,
          );
          if (i === 3 && j === 3) center = intercepted;
        }
      function overlap(a: DOMRect) {
        const x = Math.max(rect.x, a.x),
          y = Math.max(rect.y, a.y);
        return {
          x,
          y,
          w: Math.max(0, Math.min(a.right, rect.right) - x),
          h: Math.max(0, Math.min(a.bottom, rect.bottom) - y),
        };
      }
      if (visibleArea && peers.length <= 600)
        for (const peer of peers) {
          if (el.contains(peer) || peer.contains(el)) continue;
          const part = overlap(
            scrolled ? peer.getBoundingClientRect() : bounds.get(peer)!,
          );
          if (part.w > 1 && part.h > 1)
            hit(part.x + part.w / 2, part.y + part.h / 2, false);
        }
      const receiver = [...blocked].sort((a, b) => b[1] - a[1])[0]?.[0];
      const obstruction = receiver?.getBoundingClientRect(),
        inter = obstruction && overlap(obstruction);
      const pct = (a: number) => Math.round(1000 * a) / 10;
      const bad = !inside(rect);
      if (!bad && !receiver && !miss && css.pointerEvents !== "none") {
        if (outside) scrollable++;
        continue;
      }
      const issue = bad
        ? visibleArea
          ? "partially-visible"
          : "unreachable"
        : css.pointerEvents === "none"
          ? "pointer-disabled"
          : center
            ? "click-intercepted"
            : "partially-covered";
      let ancestor = parents[0],
        cause = bad
          ? "Clipped by viewport or ancestor"
          : "Overlapping hit targets",
        fix = bad
          ? "Inspect container dimensions and wrapping."
          : "Reserve space for both actions and check stacking order.";
      for (const p of parents) {
        const s = getComputedStyle(p);
        if (p.scrollWidth > p.clientWidth + 1 && p.clientWidth) {
          ancestor = p;
          if (s.display.includes("flex") && s.flexWrap === "nowrap") {
            cause = "Non-wrapping flex container";
            fix = "Allow wrapping and set min-width:0 on flexible children.";
          } else if (s.display.includes("grid")) {
            cause = "Grid minimum track sizing";
            fix = "Check minmax(0,1fr) and child minimum widths.";
          } else if (s.whiteSpace === "nowrap") {
            cause = "Unbreakable content";
            fix = "Check white-space and overflow-wrap.";
          } else if (/hidden|clip/.test(s.overflowX)) {
            cause = "Ancestor clips horizontal overflow";
            fix = "Check fixed widths, padding and available space.";
          } else continue;
          break;
        }
        if (
          p.scrollHeight > p.clientHeight + 1 &&
          /hidden|clip/.test(s.overflowY)
        ) {
          ancestor = p;
          cause = "Fixed height clips content";
          fix = "Allow vertical scrolling or use a minimum height.";
          break;
        }
      }
      if (
        receiver &&
        /absolute|fixed|sticky/.test(getComputedStyle(receiver).position)
      ) {
        cause = "Positioned element intercepts input";
        fix =
          "Reserve space for the overlay or adjust sticky offsets and stacking.";
      }
      if (css.pointerEvents === "none") {
        cause = "Pointer events disabled";
        fix = "Verify disabled semantics or a visible proxy.";
      }
      const side = document.querySelector('aside,[role="complementary"]');
      if (
        bad &&
        side &&
        !side.contains(el) &&
        side.getBoundingClientRect().width > innerWidth * 0.4 &&
        visible(side)
      ) {
        cause = "Wide sidebar competes for space";
        ancestor = side;
        fix = "Consider a collapsible drawer at this width.";
      }
      // A small decorative icon at the edge of a field is advisory. Never
      // discount another actionable control or an intercepted center.
      const decorative =
        el.matches("input") &&
        !bad &&
        !center &&
        receiver &&
        blocked.size === 1 &&
        css.pointerEvents !== "none" &&
        !receiver.closest(selector) &&
        receiver.matches('svg,svg *,[aria-hidden="true"]') &&
        inter &&
        inter.w * inter.h <= area * 0.1 &&
        miss <= samples * 0.15;
      if (decorative) {
        skip("decorative input edge candidate");
        continue;
      }
      const confidence = bad || center ? "high" : "medium";
      const problem: Problem = {
        id,
        name,
        selector: locator,
        kind: issue,
        receiver: receiver && label(receiver),
        rect: scrolled ? undefined : box(rect),
        blocker: !scrolled && obstruction ? box(obstruction) : undefined,
        intersection: scrolled ? undefined : inter,
        geometricCoverage: inter ? pct((inter.w * inter.h) / area) : 0,
        sampledInterception: samples ? pct(miss / samples) : 0,
        centerIntercepted: center,
        samples,
        visiblePercent: pct(visibleArea / area),
        confidence,
        cause,
        fix,
        ancestor: path(ancestor ?? el),
        constraint:
          ancestor && !scrolled
            ? box(ancestor.getBoundingClientRect())
            : undefined,
        stack: center
          ? document
              .elementsFromPoint(
                rect.x + rect.width / 2,
                rect.y + rect.height / 2,
              )
              .slice(0, 5)
              .map(label)
          : undefined,
        scrolled,
      };
      problems.push(problem);
      errors.push(
        name +
          (bad ? " outside reachable bounds" : " covered") +
          " (" +
          issue +
          ")" +
          (receiver ? " by " + label(receiver) : ""),
      );
    } finally {
      for (const { p, x, y } of scrollers)
        if (p.scrollLeft !== x || p.scrollTop !== y)
          p.scrollTo({ left: x, top: y, behavior: "instant" });
    }
  }
  return {
    counts,
    errors,
    ids,
    problems,
    scrollable,
    suppressed,
    evaluated,
    positions,
  };
}
