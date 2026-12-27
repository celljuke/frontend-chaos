import { merge } from "./verify-report.js";
import { judge, type VerifyItem, type VerifyResult } from "./verify.js";

const same = (item: VerifyItem) =>
  (item.reason ?? "").toLowerCase().replace(/\d+(?:\.\d+)?/g, "#");
// Split what broke into new problems and ones the old version has too. A check
// that broke for another reason before is a new problem.
export function compareVerify(now: VerifyResult, before?: VerifyResult) {
  const broke = now.items.filter((i) => i.status === "broke");
  const known = broke.filter((i) =>
    before?.items.some(
      (old) =>
        old.id === i.id && old.status === "broke" && same(old) === same(i),
    ),
  );
  const fresh = broke.filter((i) => !known.includes(i));
  return {
    fresh,
    known,
    verdict:
      now.verdict === "SKIPPED"
        ? now.verdict
        : judge(
            now.items.filter((i) => !known.includes(i)),
            // A run without a finished page is never a pass.
            now.items.some((i) => i.status === "passed") ? 1 : 0,
          ),
  };
}
export type Comparison = ReturnType<typeof compareVerify>;
// Names and reasons can hold text from the page or from file names.
const plain = (text: string) =>
  text
    .replace(/\s+/g, " ")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/([\\`*_[\]|~#!])/g, "\\$1")
    .replace(/@/g, "@&#8203;");
const line = (i: ReturnType<typeof merge>[number]) =>
  "- **" +
  plain([i.page, ...i.titles].filter(Boolean).join(" · ")) +
  "**" +
  (i.reason ? "<br>" + plain(i.reason) : "") +
  (i.next && i.status !== "passed" ? "<br>Next: " + plain(i.next) : "");
export function verifyMarkdown(
  now: VerifyResult,
  { fresh, known, verdict }: Comparison,
  baseline: "same" | "compared" | "failed" | "off",
) {
  const pick = (status: VerifyItem["status"]) =>
    now.items.filter((i) => i.status === status);
  const problems = merge(fresh).length;
  const text = [
    "## Frontend Chaos · " + verdict,
    "",
    {
      PASS: "Every required check ran and nothing new broke.",
      FAIL:
        problems === 1
          ? "This change breaks 1 thing."
          : "This change breaks " + problems + " things.",
      SKIPPED:
        "This change touches no file that a page shows, so no page was checked.",
      INCOMPLETE:
        "Nothing new broke, but some checks could not run. This is not a pass.",
    }[verdict] +
      (now.pages.length
        ? " Checked " + now.pages.map((p) => plain(p)).join(", ") + "."
        : ""),
  ];
  if (baseline === "failed")
    text.push(
      "",
      "The version before this change could not be tested, so old problems may be listed as new.",
    );
  if (baseline === "off" && fresh.length)
    text.push(
      "",
      "This was not compared with the version before the change, so these problems may be old.",
    );
  const open = (title: string, all: VerifyItem[]) => {
    // One cause often stops several checks. Say it once.
    const items = merge(all);
    if (items.length)
      text.push(
        "",
        "### " + title + " (" + items.length + ")",
        "",
        ...items.map(line),
      );
  };
  const folded = (title: string, all: VerifyItem[]) => {
    // One cause often stops several checks. Say it once.
    const items = merge(all);
    if (items.length)
      text.push(
        "",
        "<details><summary>" + title + " (" + items.length + ")</summary>",
        "",
        ...items.map(line),
        "",
        "</details>",
      );
  };
  open("New problems", fresh);
  open("Not checked", pick("not-checked"));
  folded("Already broken before this change", known);
  folded("Worth a look", pick("look-at"));
  folded("Passed", pick("passed"));
  return text.join("\n") + "\n";
}
// Shown next to the check on GitHub. The format needs its own escapes.
export function annotations({ fresh, verdict }: Comparison) {
  const data = (text: string) =>
    text.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
  return fresh.length
    ? merge(fresh)
        .slice(0, 10)
        .map(
          (i) =>
            "::error title=Frontend Chaos::" +
            data(
              [i.page, ...i.titles].filter(Boolean).join(" · ") +
                (i.reason ? ". " + i.reason : ""),
            ),
        )
    : verdict === "INCOMPLETE"
      ? [
          "::warning title=Frontend Chaos::Some checks could not run. The job summary says what to add.",
        ]
      : [];
}
