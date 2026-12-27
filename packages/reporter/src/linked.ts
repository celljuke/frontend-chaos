// Decide whether a form or button that was tested on a page belongs to a changed
// file. When in doubt it does not, and the report asks for a scenario.
import { execFileSync } from "node:child_process";
import { isInert, isSource } from "./change.js";
import type { Outcome } from "./interact.js";

export type Tested = {
  page: string;
  // Method and path, such as POST /api/orders.
  request: string;
  // Text of the button and names of the fields. They are never printed.
  label?: string;
  marks: string[];
  failed?: Outcome;
  double?: Outcome;
};
type Write = { method: string; address: string };

const count = (source: string, pattern: RegExp) =>
  [...source.matchAll(pattern)].length;
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Every request that the file sends to change data. Undefined when at least one
// of them has no readable address, for example because a helper sends it.
export function writesOf(source: string): Write[] | undefined {
  const found = [
    ...[
      ...source.matchAll(
        /\bfetch\s*(?:<[^>()]*>)?\(\s*(["'`])((?:(?!\1)[^\n])+)\1(?:(?!fetch)[^;]){0,400}?\bmethod\s*:\s*["'`](post|put|patch|delete)\b/gi,
      ),
    ].map(([, , address, method]) => ({ method, address })),
    ...[
      ...source.matchAll(
        /\.(post|put|patch|delete)\s*(?:<[^()]*>)?\(\s*(["'`])((?:(?!\2)[^\n])+)\2/gi,
      ),
    ].map(([, method, , address]) => ({ method, address })),
  ].map(({ method, address }) => ({
    method: method.toUpperCase(),
    address: address
      .replace(/^\$\{[^}]*\}/, "")
      .replace(/^https?:\/\/[^/]+/, "")
      .replace(/[?#].*$/, ""),
  }));
  const sent =
    count(
      source,
      /\bmethod\s*[:=]\s*\{?\s*["'`](?:post|put|patch|delete)\b/gi,
    ) +
    count(
      source,
      /\b(?:axios|api|client|http|ky|\$http|\$fetch)\.(?:post|put|patch|delete)\s*[(<]/gi,
    );
  const hooks = count(source, /\buseMutation\s*\(/g);
  if (
    !found.length ||
    found.length < sent ||
    hooks > found.length ||
    (!hooks && /\.mutate(?:Async)?\s*\(/.test(source)) ||
    /<form[^>]*\baction=\{|\buseActionState\s*\(/.test(source) ||
    found.some((w) => !/[a-z]/i.test(w.address.replace(/\$\{[^}]*\}/g, "")))
  )
    return;
  return found;
}
export function sentTo({ method, address }: Write, request: string) {
  const [verb, path] = request.split(" ");
  const pattern = address
    .replace(/^\/|\/$/g, "")
    .split(/\$\{[^}]*\}/)
    .map(escaped)
    .join("[^/]+");
  return verb === method && RegExp("(?:^|/)" + pattern + "/?$").test(path);
}
// The text of an element or a quoted value, not a part of another word.
const says = (source: string, text: string) =>
  RegExp("[>\"'`}]\\s*" + escaped(text) + "\\s*[<\"'`{*:]").test(source);
// The file that has the button and every field of the form is where it comes from.
function looksLike(source: string, t: Tested) {
  return (
    !!t.label &&
    t.label.length > 1 &&
    !t.label.includes("#") &&
    says(source, t.label) &&
    t.marks.every((m) => says(source, m))
  );
}
export function filesWith(text: string) {
  try {
    return execFileSync("git", ["grep", "-lFz", "--untracked", "-e", text], {
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    })
      .split("\0")
      .filter((f) => f && isSource(f) && !isInert(f));
  } catch {
    return [];
  }
}
// The tests of this file's own forms and buttons. Undefined when one of its
// requests was not tested, or when that cannot be told.
export function testsOf(
  file: string,
  source: string,
  tested: Tested[],
  find: (text: string) => string[] = filesWith,
): Tested[] | undefined {
  const alone = (text: string) => find(text).every((f) => f === file);
  const writes = writesOf(source);
  if (writes) {
    const left = [...tested],
      used: Tested[] = [];
    for (const write of writes) {
      const literal = write.address
        .split(/\$\{[^}]*\}/)
        .sort((a, b) => b.length - a.length)[0];
      const own = alone(literal);
      const at = left.findIndex(
        (t) => sentTo(write, t.request) && (own || looksLike(source, t)),
      );
      if (at < 0) return;
      used.push(...left.splice(at, 1));
    }
    return used;
  }
  // The address is somewhere else. With a single save in the file, its form can
  // still be recognized by its button and its fields.
  const saves = [
    /\buseMutation\s*\(/g,
    /\.mutate(?:Async)?\s*\(/g,
    /<form[^>]*\baction=\{/g,
    /\buseActionState\s*\(/g,
    /\bonSubmit\s*=|@submit\b|on:submit\b/g,
    /\bmethod\s*:\s*["'`](?:post|put|patch|delete)\b/gi,
  ].map((p) => count(source, p));
  if (saves.some((n) => n > 1)) return;
  const own = tested.filter(
    (t) => looksLike(source, t) && (t.marks.length > 0 || alone(t.label!)),
  );
  return own.length === 1 ? own : undefined;
}
