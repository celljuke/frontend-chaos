import { test, expect } from "vitest";
import {
  diagnose,
  compareRow,
  readBaseline,
} from "../../dist/packages/reporter/src/diagnosis.js";
import { renderScan } from "../../dist/packages/reporter/src/scan-report.js";

const issue = (group, extra = {}) => ({
  group,
  kind: "clipped",
  location: ":scope > :nth-child(" + group + ")",
  severity: "error",
  pixels: 12,
  evidence: { area: "main › button", fresh: true, ...extra },
});
test("intentional ellipsis ranks below new clipping and repeated observations are grouped", () => {
  const findings = diagnose([
    issue(1, { ellipsis: true }),
    issue(1, { ellipsis: true }),
    issue(2),
    issue(3, { fresh: false }),
  ]);
  expect(findings.map((f) => f.confidence)).toEqual(["high", "medium", "low"]);
  expect(findings[2].count).toBe(2);
});
test("comparison preserves pixel deltas, distinguishes incomplete and escapes previous data", () => {
  const row = {
    name: "desktop",
    width: 1280,
    status: "review",
    detail: "check",
    findings: diagnose([issue(1), issue(2)]),
  };
  const old = {
    ...row,
    findings: diagnose([
      { ...issue(1), pixels: 20 },
      issue(3, { area: "<img onerror=bad>" }),
    ]),
  };
  expect(compareRow(row, { ...old, status: "incomplete" })).toContain(
    "unavailable",
  );
  expect(row.missing).toBeUndefined();
  expect(compareRow(row, old)).toContain(
    "1 new · 1 retained · 1 no longer measured",
  );
  expect(row.findings[0].change).toContain("20 → 12px");
  expect(row.findings[1].change).toBe("new");
  const html = renderScan({ status: "review", rows: [row] });
  expect(html).toContain("&lt;img onerror=bad&gt;");
  expect(html).not.toContain("<img onerror");
  expect(() => readBaseline("../scan-abc", "test")).toThrow(/previous local/);
});
