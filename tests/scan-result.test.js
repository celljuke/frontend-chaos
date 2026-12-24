import { expect, test } from "vitest";
import {
  fitChecks,
  resultLimit,
  scanResult,
} from "../dist/packages/mcp/src/scan-result.js";

const text = (n) => "x".repeat(n);
const row = (i, status) => ({
  name: "check-" + i,
  width: 375,
  status,
  detail: status + text(2000),
  geometry: { errors: Array(40).fill(text(500)), problems: [] },
  findings: Array(100).fill({
    kind: "clipped",
    area: "main",
    selector: text(200),
    pixels: 4,
    confidence: "medium",
    reason: text(400),
  }),
});
const report = (rows) => ({
  dir: ".frontend-chaos/scan-x",
  status: "confirmed",
  summary: { headline: "h" },
  defects: [],
  rows,
});
const size = (value) => JSON.stringify(value).length;

test("scan results stay small and keep the checks that need work", () => {
  const one = scanResult(report([row(0, "review")]));
  expect(size(one)).toBeLessThan(5000);
  expect(one.rows[0]).toMatchObject({ totalFindings: 100, totalControls: 40 });
  expect(one.more).toContain("chaos_investigate");

  const status = (i) => (i === 29 ? "confirmed" : "pass");
  const many = scanResult(
    report(Array.from({ length: 30 }, (_, i) => row(i, status(i)))),
  );
  expect(size(many)).toBeLessThanOrEqual(resultLimit);
  expect(many.rows).toHaveLength(30);
  expect(many.rows[29].findings).toHaveLength(3);
  expect(many.rows[0].findings).toBeUndefined();

  const huge = scanResult(
    report(Array.from({ length: 200 }, (_, i) => row(i, status(i)))),
  );
  expect(size(huge)).toBeLessThanOrEqual(resultLimit);
  expect(huge.rows[0].status).toBe("confirmed");
  expect(huge.rows.length + huge.omittedRows).toBe(200);
});

test("evidence for many checks names the checks it leaves out", () => {
  const rows = Array.from({ length: 9 }, (_, i) => ({
    check: "c" + i,
    data: text(9000),
  }));
  const result = fitChecks(rows);
  expect(size(result)).toBeLessThan(resultLimit + 500);
  expect(result.at(-1).omittedChecks).toContain("c8");
  expect(fitChecks(rows.slice(0, 2))).toEqual(rows.slice(0, 2));
});
