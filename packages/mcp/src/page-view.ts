import { hidePrivate } from "@frontend-chaos/reporter";

const limit = 8000;
const cut = (text: string) =>
  text.length <= limit
    ? text
    : text.slice(0, limit).replace(/\n[^\n]*$/, "") +
      "\n(cut, use chaos_read_page with a selector to read one part)";

// Lines that changed, each group under the unchanged line before it.
export function changes(before: string, after: string) {
  const a = before.split("\n"),
    b = after.split("\n");
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  )
    tail++;
  const x = a.slice(head, a.length - tail),
    y = b.slice(head, b.length - tail);
  if (x.length * y.length > 1000000) return;
  // Longest common subsequence, so moved lines show up as well.
  const table = Array.from(
    { length: x.length + 1 },
    () => new Uint32Array(y.length + 1),
  );
  for (let i = x.length - 1; i >= 0; i--)
    for (let j = y.length - 1; j >= 0; j--)
      table[i][j] =
        x[i] === y[j]
          ? table[i + 1][j + 1] + 1
          : Math.max(table[i + 1][j], table[i][j + 1]);
  const lines: string[] = [];
  let i = 0,
    j = 0,
    context: string | undefined = b[head - 1];
  const add = (line: string) => {
    if (context !== undefined) lines.push("  " + context);
    context = undefined;
    lines.push(line);
  };
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) {
      context = x[i++];
      j++;
    } else if (
      i < x.length &&
      (j >= y.length || table[i + 1][j] >= table[i][j + 1])
    )
      add("- " + x[i++]);
    else add("+ " + y[j++]);
  }
  return lines.join("\n");
}

// The first look shows the page. Later ones show only what changed.
export function pageText(before: string | undefined, after: string) {
  if (before === undefined) return { page: cut(after) };
  if (before === after) return { page: "unchanged" };
  const changed = changes(before, after);
  return changed !== undefined && changed.length < after.length / 2
    ? { changed: cut(changed) }
    : { page: cut(after) };
}

export const hideAll = <T>(value: T): T =>
  typeof value === "string"
    ? (hidePrivate(value) as T)
    : Array.isArray(value)
      ? (value.map(hideAll) as T)
      : value && typeof value === "object"
        ? (Object.fromEntries(
            Object.entries(value).map(([k, v]) => [k, hideAll(v)]),
          ) as T)
        : value;
