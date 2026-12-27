import type { Page, Request, Response, Route } from "playwright";
import { isRead } from "./graphql.js";
import { peerReads } from "./trpc.js";

type Item = Record<string, unknown>;
type Save = { method: string; path: string; item: Item };
const plain = (value: unknown): value is Item =>
  !!value && typeof value === "object" && !Array.isArray(value);
const ids = ["id", "_id", "uuid", "slug", "key"];
const isNamed = (item: unknown, id: string) =>
  plain(item) && ids.some((k) => k in item && String(item[k]) === id);
// The one list of items in an answer, such as [..] or {items: [..], total: 2}.
function listIn(
  body: unknown,
  deep = true,
): { list: unknown[]; holder?: Item } | undefined {
  if (Array.isArray(body))
    return body.every(plain) ? { list: body } : undefined;
  if (!plain(body)) return;
  const lists = Object.values(body).filter(
    (v): v is Item[] => Array.isArray(v) && v.every(plain),
  );
  if (lists.length === 1) return { list: lists[0], holder: body };
  if (!lists.length && deep && plain(body.data))
    return listIn(body.data, false);
}
const paging =
  /^(?:page|limit|offset|skip|take|size|per_?page|page_?size|sort|order|order_?by|cursor|_|t|ts)$/i;
// Whether an item belongs in a list asked for with this query. Undefined means
// that only the server knows, for example for a search.
function belongs(item: Item, query: URLSearchParams): boolean | undefined {
  let sure = true;
  for (const [key, value] of query) {
    if (!value || paging.test(key)) continue;
    if (!(key in item)) sure = false;
    else if (String(item[key]) !== value) return false;
  }
  return sure || undefined;
}
function sent(request: Request): unknown {
  const type = request.headers()["content-type"] ?? "";
  const text = request.postData();
  if (!text) return {};
  if (type.includes("x-www-form-urlencoded"))
    return Object.fromEntries(new URLSearchParams(text));
  return type.includes("json") ? JSON.parse(text) : {};
}

// Answers saves with a made-up success and shows them in later reads, as a
// server would. Everything stays in memory and nothing is sent.
export function remember(page: Page, origin: string) {
  const answers = new Map<string, Promise<unknown>>();
  const saves: Save[] = [];
  // Addresses that answered with a list before something was saved there.
  const lists = new Set<string>();
  let made = 9000;
  const keep = (response: Response) => {
    const request = response.request();
    const url = new URL(request.url());
    if (
      url.origin !== origin ||
      request.method() !== "GET" ||
      !response.ok() ||
      !["fetch", "xhr"].includes(request.resourceType()) ||
      !(response.headers()["content-type"] ?? "").includes("json")
    )
      return;
    answers.delete(url.pathname);
    answers.set(
      url.pathname,
      response.json().catch(() => undefined),
    );
    if (answers.size > 40) answers.delete(answers.keys().next().value!);
  };
  page.on("response", keep);
  const known = async (path: string) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<undefined>((done) => {
      timer = setTimeout(() => done(undefined), 1000);
    });
    return Promise.race([answers.get(path), late]).finally(() =>
      clearTimeout(timer),
    );
  };
  const split = (path: string) => {
    const at = path.lastIndexOf("/");
    return {
      parent: path.slice(0, at),
      id: decodeURIComponent(path.slice(at + 1)),
    };
  };
  const clean = (path: string) => path.replace(/(.)\/$/, "$1");

  // Returns nothing when a guess would only mislead the page.
  async function answer(request: Request) {
    const method = request.method(),
      path = clean(new URL(request.url()).pathname);
    if (
      request.isNavigationRequest() ||
      request.headers()["next-action"] ||
      /graphql|\/trpc\//.test(path)
    )
      return;
    let body: unknown;
    try {
      body = sent(request);
    } catch {
      return;
    }
    // GraphQL under another address, or several calls in one.
    if (plain(body) && "query" in body && "variables" in body) return;
    const created = method === "POST";
    const status = created ? 201 : 200;
    // Some pages read a body after a delete, and none break on an empty one.
    if (method === "DELETE") {
      saves.push({ method, path, item: {} });
      return { status, json: {} as unknown };
    }
    if (!plain(body)) return { status, json: body };
    const { parent, id } = split(path);
    const own = await known(path);
    const inList = listIn(own);
    if (inList) lists.add(path);
    const near = inList ? undefined : listIn(await known(parent));
    // Fields that the page did not send look like those of another item.
    const base = created
      ? inList?.list.at(-1)
      : (near?.list.find((i) => isNamed(i, id)) ??
        (plain(own) && plain(own.data) ? own.data : inList ? undefined : own));
    const item: Item = { ...(plain(base) ? base : {}), ...body };
    if (created) {
      const name = ids.find((k) => plain(base) && k in base) ?? "id";
      const type = plain(base) ? typeof base[name] : "number";
      made++;
      if (!(name in body)) item[name] = type === "string" ? String(made) : made;
    }
    saves.push({ method, path, item: created ? item : body });
    // Follow the envelope that the same address uses for reads.
    const holder = (inList ?? near)?.holder ?? (plain(own) ? own : undefined);
    const outer: Item = {};
    for (const key of ["ok", "success"])
      if (holder?.[key] === true) outer[key] = true;
    if (holder && "data" in holder && !("data" in item)) outer.data = item;
    return { status, json: { ...item, ...outer } as unknown };
  }

  function apply(url: URL, body: unknown): { body: unknown } | "gone" | void {
    const path = clean(url.pathname);
    let changed = false;
    const count = (holder: Item | undefined, by: number) => {
      for (const key of ["total", "count", "totalCount", "total_count"])
        if (typeof holder?.[key] === "number")
          holder[key] = (holder[key] as number) + by;
    };
    for (const save of saves) {
      const { parent, id } = split(save.path);
      const own = path === save.path;
      if (save.method === "DELETE" && own) return "gone";
      if (save.method === "POST") {
        const found = own && listIn(body);
        if (!found || !belongs(save.item, url.searchParams)) continue;
        found.list.push(structuredClone(save.item));
        count(found.holder, 1);
        changed = true;
        continue;
      }
      if (own && plain(body)) {
        Object.assign(
          plain(body.data) ? body.data : body,
          structuredClone(save.item),
        );
        changed = true;
        continue;
      }
      const found = path === parent && listIn(body);
      const at = found ? found.list.findIndex((i) => isNamed(i, id)) : -1;
      if (!found || at < 0) continue;
      changed = true;
      if (save.method !== "DELETE") {
        const item = Object.assign(
          found.list[at] as Item,
          structuredClone(save.item),
        );
        if (belongs(item, url.searchParams) !== false) continue;
      }
      found.list.splice(at, 1);
      count(found.holder, -1);
    }
    return changed ? { body } : undefined;
  }
  // Answer a read with the remembered saves. False when they do not matter.
  async function read(route: Route) {
    const request = route.request(),
      url = new URL(request.url()),
      path = clean(url.pathname);
    if (
      request.method() !== "GET" ||
      !isRead(request) ||
      !["fetch", "xhr"].includes(request.resourceType()) ||
      !saves.some((s) => s.path === path || split(s.path).parent === path)
    )
      return false;
    try {
      const peer = peerReads.get(page);
      let body: unknown;
      if (peer) body = await peer(route, url);
      else {
        const response = await route.fetch({ maxRedirects: 0, timeout: 15000 });
        if (!response.ok()) return false;
        body = await response.json();
      }
      const result = apply(url, body);
      if (!result) return false;
      await route.fulfill(
        result === "gone" ? { status: 404, json: {} } : { json: result.body },
      );
      return true;
    } catch {
      // The normal way then shows the page what is wrong.
      return false;
    }
  }
  return {
    answer,
    read,
    hasList: (path: string) => lists.has(clean(path)),
    stop: () => page.off("response", keep),
  };
}
