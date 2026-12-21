export type Issue = {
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
    mode === "chaos" ? ["expand", "rtl", "images", "zoom", "numbers"] : [mode];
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
  for (const el of scope) {
    if (el.closest("script,style,textarea,svg,noscript,template")) continue;
    for (const n of el.childNodes) {
      if (!(n instanceof Text) || !n.data.trim()) continue;
      if (modes.includes("expand"))
        n.data +=
          " " + n.data.trim().slice(0, Math.ceil(n.data.trim().length * 0.6));
      if (modes.includes("numbers"))
        n.data = n.data.replace(/\d[\d,.]*/g, "999,999,999.99");
      if (modes.includes("names")) n.data = "Alexandria".repeat(8);
      if (modes.includes("empty")) n.data = "";
    }
  }
  return true;
}

export function inspect(input: Element | string) {
  const root =
    typeof input === "string" ? document.querySelector(input) : input;
  if (!root) throw Error("Missing target");
  const issues: Issue[] = [];
  const label = (el: Element) =>
    el.id
      ? "#" + el.id
      : el.tagName.toLowerCase() +
        "." +
        [...el.classList].slice(0, 2).join(".");
  const add = (kind: string, el: Element, more: Partial<Issue> = {}) =>
    issues.push({ kind, target: label(el), ...more });
  const all = [root, ...root.querySelectorAll("*")];
  for (const el of all) {
    const style = getComputedStyle(el),
      box = el.getBoundingClientRect();
    if (el instanceof HTMLImageElement && el.complete && !el.naturalWidth)
      add("broken-image", el);
    if (
      el.matches("a[href],button,input,select,textarea") &&
      (style.visibility === "hidden" ||
        style.opacity === "0" ||
        !box.width ||
        !box.height)
    )
      add("invisible-control", el);
    if (!box.width || !box.height) continue;
    if (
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
      add("vertical-clip", el);
    if (box.right > innerWidth + 1 || box.left < -1)
      add("outside-viewport", el);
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
  return issues;
}
