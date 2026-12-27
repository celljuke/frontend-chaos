import type { Page, Request } from "playwright";

// What happened since an agent last looked at the page.
export type Seen = {
  writes: { method: string; path: string; answer: string }[];
  dialogs: { type: string; message: string; answer: string }[];
  scrolled?: {
    x: number;
    y: number;
    // How much further the same area could still go that way.
    left: { x: number; y: number };
  };
};

// A made-up success for a save. The answer repeats what was sent, because many
// pages show the answer. Returns nothing when a guess would only mislead.
export function echo(request: Request, id: number) {
  const type = request.headers()["content-type"] ?? "";
  if (
    request.isNavigationRequest() ||
    request.headers()["next-action"] ||
    /graphql|\/trpc\//.test(new URL(request.url()).pathname)
  )
    return;
  // Some pages read a body after a delete, and none break on an empty one.
  if (request.method() === "DELETE") return { status: 200, json: {} };
  const sent = request.postData();
  let body: unknown = {};
  if (sent && type.includes("json"))
    try {
      body = JSON.parse(sent);
    } catch {
      return;
    }
  else if (sent && type.includes("x-www-form-urlencoded"))
    body = Object.fromEntries(new URLSearchParams(sent));
  const created = request.method() === "POST";
  const plain = body && typeof body === "object" && !Array.isArray(body);
  // Batched calls and GraphQL under another address need their own shape.
  if (plain && "query" in (body as object) && "variables" in (body as object))
    return;
  return {
    status: created ? 201 : 200,
    json: created && plain ? { id, ...(body as object) } : body,
  };
}

// Wait until the page stops changing, but never long.
export async function settle(page: Page) {
  const quiet = () =>
    page.evaluate(
      () =>
        new Promise<void>((done) => {
          const finish = () => {
            observer.disconnect();
            clearTimeout(timer);
            clearTimeout(limit);
            done();
          };
          const observer = new MutationObserver(() => {
            clearTimeout(timer);
            timer = setTimeout(finish, 150);
          });
          let timer = setTimeout(finish, 150);
          const limit = setTimeout(finish, 800);
          observer.observe(document, {
            subtree: true,
            childList: true,
            attributes: true,
            characterData: true,
          });
        }),
    );
  try {
    await quiet();
  } catch {
    // The step opened another page.
    await page.waitForLoadState("domcontentloaded");
    await quiet();
  }
}

// How far everything on the page is scrolled, added up.
export function scrolled() {
  let x = window.scrollX,
    y = window.scrollY;
  for (const el of document.querySelectorAll("body *")) {
    x += el.scrollLeft;
    y += el.scrollTop;
  }
  return { x: Math.round(x), y: Math.round(y) };
}

export function scrollLeft(el: Element, by: { x: number; y: number }) {
  const page = document.scrollingElement ?? document.documentElement;
  const rest = (axis: "x" | "y") => {
    if (!by[axis]) return 0;
    let box: Element | null = el;
    for (; box && box !== page; box = box.parentElement) {
      const style = getComputedStyle(box);
      if (
        /auto|scroll/.test(axis === "y" ? style.overflowY : style.overflowX) &&
        (axis === "y"
          ? box.scrollHeight > box.clientHeight
          : box.scrollWidth > box.clientWidth)
      )
        break;
    }
    box ??= page;
    const [at, end] =
      axis === "y"
        ? [box.scrollTop, box.scrollHeight - box.clientHeight]
        : [box.scrollLeft, box.scrollWidth - box.clientWidth];
    return Math.max(0, Math.round(by[axis] > 0 ? end - at : at));
  };
  return { x: rest("x"), y: rest("y") };
}

// Text that must not leave the page: passwords, one-time codes and card fields.
// With all set, everything inside the element, for selectors the user masked.
// The same goes for elements marked data-chaos-private.
export function hiddenText(root: Element, all: boolean | null) {
  const found: string[] = [];
  const add = (value: string | null | undefined) => {
    const text = value?.replace(/\s+/g, " ").trim();
    if (text) found.push(text);
  };
  const visit = (node: Node, all: boolean) => {
    if (node instanceof Element && node.hasAttribute("data-chaos-private"))
      all = true;
    if (all && node instanceof Text) add(node.data);
    if (node instanceof Element) {
      const field =
        node instanceof HTMLInputElement ||
        node instanceof HTMLTextAreaElement ||
        node instanceof HTMLSelectElement;
      if (
        field &&
        (all ||
          node.type === "password" ||
          /password|one-time-code|\bcc-/.test(node.autocomplete))
      )
        add(node.value);
      if (all)
        for (const name of [
          "aria-label",
          "aria-description",
          "aria-valuetext",
          "alt",
          "title",
          "placeholder",
        ])
          add(node.getAttribute(name));
      if (node.shadowRoot) visit(node.shadowRoot, all);
    }
    for (const child of node.childNodes) visit(child, all);
  };
  visit(root, !!all);
  return found;
}

// The element that receives the next key press, as a person would name it.
export function focusedName() {
  let el = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  if (!el || el === document.body) return "nothing";
  const label =
    el.getAttribute("aria-label") ||
    ("labels" in el &&
      (el as HTMLInputElement).labels?.[0]?.textContent
        ?.replace(el.textContent ?? "", "")
        .trim()) ||
    el.getAttribute("placeholder") ||
    (el.matches("input,textarea,select") ? "" : el.textContent?.trim()) ||
    el.id;
  return (
    (el.getAttribute("role") ?? el.localName) +
    (label ? ' "' + label.replace(/\s+/g, " ") + '"' : "")
  );
}

export function hideSecrets(text: string, secrets: string[]) {
  const longest = [...new Set(secrets)].sort((a, b) => b.length - a.length);
  for (const secret of longest)
    // The page text escapes quotes inside names.
    for (const form of new Set([secret, JSON.stringify(secret).slice(1, -1)]))
      text =
        form.length > 2
          ? text.replaceAll(form, "[hidden]")
          : // Hiding every "5" would make the rest unreadable.
            text.replace(
              new RegExp(
                "(?<![\\p{L}\\p{N}])" +
                  form.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&") +
                  "(?![\\p{L}\\p{N}])",
                "gu",
              ),
              "[hidden]",
            );
  return text;
}
