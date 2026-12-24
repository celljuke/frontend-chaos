import type { Observed } from "@frontend-chaos/network";
import type { Row } from "./scan.js";

type Blocked = NonNullable<Observed["blocked"]>[number];
const reasons = {
  write: "blocked write",
  "cross-origin": "blocked, other origin",
  redirect: "blocked redirect",
  failed: "request failed",
  socket: "live socket closed",
};
const label = (b: Blocked) =>
  b.method + " " + b.target + " (" + reasons[b.reason] + ")";

// Blocking a script or an API can itself make an app throw.
const mayBreakApp = (row: Row) =>
  row.runtime?.blocked?.some(
    (b) => b.type === "script" || b.impact !== "note",
  ) ?? false;

export function mergeRuntime(row: Row, next: Row) {
  if (!next.runtime) return;
  const a = (row.runtime ??= {}),
    b = next.runtime;
  for (const key of ["pageErrors", "consoleErrors"] as const)
    if (b[key]) a[key] = [...new Set([...(a[key] ?? []), ...b[key]])];
  for (const item of b.blocked ?? [])
    if (!a.blocked?.some((v) => label(v) === label(item)))
      (a.blocked ??= []).push(item);
  for (const item of b.failedResponses ?? [])
    if (
      !a.failedResponses?.some(
        (v) =>
          v.method === item.method &&
          v.target === item.target &&
          v.status === item.status,
      )
    )
      (a.failedResponses ??= []).push(item);
}

// Decide what the evidence is worth after every attempt has finished.
// A check that could not see the real page must never report a pass.
export function applyCoverage(row: Row, repeated: string[], injected: boolean) {
  const seen = row.runtime;
  const notes: string[] = [];
  const review = (text: string) => {
    if (row.status === "pass") row.status = "review";
    notes.push(text);
  };
  if (seen?.pageErrors) {
    const first = seen.pageErrors[0];
    if (injected)
      review("Uncaught exception after the injected response · " + first);
    else if (mayBreakApp(row))
      review(
        "Uncaught exception, possibly caused by a blocked request · " + first,
      );
    else if (repeated.length) {
      row.confirmedErrors = repeated;
      if (row.status !== "incomplete") row.status = "confirmed";
      notes.push(
        "Uncaught exception repeated across all attempts · " + repeated[0],
      );
    } else review("Uncaught exception · " + first);
  }
  const server = seen?.failedResponses?.find((r) => r.status >= 500);
  if (server && !injected)
    review(
      "Server error · " +
        server.method +
        " " +
        server.target +
        " returned " +
        server.status,
    );
  if (row.geometry && !row.geometry.evaluated)
    review("0 controls measured, so check the ready marker and page content");
  if (row.unmeasured) {
    const { frames, shadowControls } = row.unmeasured;
    review(
      "Not measured · " +
        [
          shadowControls &&
            shadowControls +
              (shadowControls === 1 ? " control" : " controls") +
              " in shadow DOM",
          frames && frames + (frames === 1 ? " iframe" : " iframes"),
        ]
          .filter(Boolean)
          .join(", "),
    );
  }
  const blocked = seen?.blocked ?? [];
  const partial = blocked.filter((b) => b.impact === "review");
  if (partial.length)
    review("The page may differ from normal use · " + label(partial[0]));
  const hidden = blocked.filter((b) => b.impact === "incomplete");
  if (hidden.length) {
    const known = row.status === "confirmed";
    if (!known) row.status = "incomplete";
    notes.unshift(
      (known
        ? "Page data was also blocked, so other problems may be hidden · "
        : "Page data was blocked, so this result is incomplete · ") +
        label(hidden[0]),
    );
  }
  if (notes.length)
    row.detail = [row.detail.replace(/\.$/, ""), ...notes].join(". ") + ".";
}

export function coverageSummary(rows: Row[]) {
  const found = new Map<string, { rank: number; checks: number }>();
  const add = (rank: number, text: string) => {
    const old = found.get(text);
    if (old) old.checks++;
    else found.set(text, { rank, checks: 1 });
  };
  let hidden = false,
    unfixable = false;
  for (const row of rows) {
    const seen = row.runtime;
    const lines = new Map<string, number>();
    for (const b of seen?.blocked ?? []) {
      if (b.impact === "incomplete") {
        hidden = true;
        if (b.reason !== "cross-origin") unfixable = true;
      }
      lines.set(label(b), { incomplete: 0, review: 3, note: 5 }[b.impact]);
    }
    for (const e of seen?.pageErrors ?? [])
      lines.set("Uncaught exception · " + e, 1);
    for (const r of row.injected ? [] : (seen?.failedResponses ?? []))
      lines.set(
        r.method + " " + r.target + " returned " + r.status,
        r.status >= 500 ? 2 : 4,
      );
    for (const e of seen?.consoleErrors ?? []) lines.set("Console · " + e, 4);
    if (row.unmeasured?.shadowControls)
      lines.set("Controls inside shadow DOM were not measured", 3);
    if (row.unmeasured?.frames) lines.set("Iframes were not measured", 3);
    if (row.geometry && !row.geometry.evaluated)
      lines.set("0 controls measured", 3);
    for (const [text, rank] of lines) add(rank, text);
  }
  const sorted = [...found].sort(
    (a, b) => a[1].rank - b[1].rank || b[1].checks - a[1].checks,
  );
  return {
    lines: sorted
      .slice(0, 12)
      .map(
        ([text, { checks }]) =>
          text + " · " + checks + (checks === 1 ? " check" : " checks"),
      ),
    omitted: Math.max(0, sorted.length - 12),
    next: hidden
      ? [
          "The page did not receive all of its data.",
          "For a local API on another port, add its origin to allowOrigins in frontend-chaos.config.ts.",
          ...(unfixable
            ? [
                "Mock required writes in a scenario and check failed or redirected requests.",
              ]
            : []),
          "List requests the page does not need in ignoreBlocked.",
        ].join(" ")
      : undefined,
  };
}
