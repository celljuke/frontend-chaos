import type { execute } from "@frontend-chaos/reporter";

type Result = Awaited<ReturnType<typeof execute>>;
const cases: Record<string, string> = {
  "race-fixed": "The same searches on the fixed page",
  empty: "No matches",
  "http-500": "The server fails",
  offline: "The connection drops",
  timeout: "The request times out",
  pending: "A slow answer shows a pending state first",
};
// The first thing a new user sees, so one line per check and one next step.
export function readableDemo(reports: Result[]) {
  const bug = reports.find((r) => r.name === "race-broken");
  const caught = bug?.status === "fail" && bug.actual === "Paris";
  const lines = [
    "Frontend Chaos demo",
    "A small search page with a planted bug, tested in a real browser.",
    "",
  ];
  if (bug)
    lines.push(
      caught ? "BUG FOUND  An old answer replaces the new one" : "ERROR",
      ...(caught
        ? [
            "  Search for Paris, then for London. The answer for Paris arrives last.",
            "  Expected “" +
              bug.expected +
              "”, but the page shows “" +
              bug.actual +
              "”.",
          ]
        : ["  The planted bug was not found. Run the demo again."]),
      "  Report: " + bug.dir + "/report.html",
      "",
    );
  for (const [name, title] of Object.entries(cases)) {
    const result = reports.find((r) => r.name === name);
    if (!result) continue;
    lines.push(
      result.status === "pass"
        ? "PASS  " + title + " · shows “" + result.actual + "”"
        : result.status.toUpperCase() +
            "  " +
            title +
            " · " +
            result.dir +
            "/report.html",
    );
  }
  lines.push("", "Next, add it to your own app: npx frontend-chaos init");
  return lines.join("\n");
}
