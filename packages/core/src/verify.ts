import { z } from "zod/v4";
import { gitRef } from "./git-ref.js";
import { path } from "./path.js";
import { parseScenario, schema, type Scenario } from "./scenario.js";

const selector = z.string().trim().min(1).max(1024);
const file = z.string().min(1).max(1024);
export const pageShape = z.strictObject({
  path,
  // Visible only after the page's data has rendered.
  ready: selector.optional(),
  loading: selector.optional(),
  errorMarker: selector.optional(),
  auth: z.boolean().optional(),
  // Requests that may fail without telling the user, such as a badge count.
  optionalReads: z.array(path).max(30).optional(),
});
export const browserName = z.enum(["chromium", "firefox", "webkit"]);
export type BrowserName = z.output<typeof browserName>;
export const verifyShape = {
  base: z
    .string()
    .regex(gitRef, "Expected a branch name or commit, such as main or HEAD^")
    .optional(),
  pages: z.array(pageShape).max(50).default([]),
  // Files or inline plans. The chaos directory is always searched too.
  scenarios: z
    .array(z.union([file, z.record(z.string(), z.unknown())]))
    .max(50)
    .default([]),
  checklist: file.optional(),
  maxPages: z.number().int().min(1).max(50).default(10),
  maxReads: z.number().int().min(0).max(40).default(8),
  // Click controls that load data and try simple forms, with made-up answers.
  clicks: z.boolean().default(true),
  // Labels, contrast and whether a screen reader is told about an error.
  accessibility: z.boolean().default(true),
  browser: browserName.default("chromium"),
  // Let the checks that are new in 1.6 fail a change. They only advise otherwise.
  strict: z.boolean().default(false),
  // Leave out other changed pages when pages are named.
  only: z.boolean().default(false),
  slowMs: z.number().int().min(100).max(8000).default(1500),
  timeoutMs: z.number().int().min(2000).max(30000).default(10000),
};
export const verifySchema = z
  .strictObject(verifyShape)
  .refine(
    (v) => new Set(v.pages.map((p) => p.path)).size === v.pages.length,
    "List each page once",
  )
  .refine((v) => v.slowMs < v.timeoutMs, "slowMs must be below timeoutMs");
export type VerifyInput = z.input<typeof verifySchema>;
export type VerifyPlan = z.output<typeof verifySchema>;

export const checklistSchema = z
  .strictObject({
    request: z.string().trim().min(1).max(4000),
    items: z
      .array(
        z.strictObject({
          id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,60}$/),
          text: z.string().trim().min(1).max(500),
          scenarios: z.array(file).max(10).default([]),
        }),
      )
      .min(1)
      .max(40),
    approval: z.strictObject({ digest: z.string(), at: z.string() }).optional(),
  })
  .refine(
    (v) => new Set(v.items.map((i) => i.id)).size === v.items.length,
    "Use distinct checklist ids",
  );
export type Checklist = z.output<typeof checklistSchema>;

// Decide from the steps, not from a name or a label, whether a scenario really
// double-clicks and really counts the write.
export function testsDoubleClick(input: Scenario) {
  const plan = parseScenario(input);
  const { expect } = plan;
  return (
    plan.steps.some((s) => s.op === "doubleClick") &&
    "count" in expect &&
    expect.count === 1 &&
    expect.method !== "GET" &&
    plan.requests.some(
      (r) => r.method === expect.method && r.url === expect.url,
    )
  );
}
export const testsFailedSave = (input: Scenario) =>
  "failedSave" in parseScenario(input).expect;
export type ScenarioPlan = z.output<typeof schema>;

const writes =
  /\buseMutation\s*\(|\.mutate(?:Async)?\s*\(|\bmethod\s*[:=]\s*\{?\s*["'`](?:post|put|patch|delete)\b|\b(?:axios|api|client|http|ky|\$http|\$fetch)\.(?:post|put|patch|delete)\s*[(<]|["']use server["']|<form[^>]*\baction=\{|\buseActionState\s*\(/i;
const forms = /\bonSubmit\b|@submit\b|on:submit\b|<form\b/i;
// A pattern match is a reason to ask for a test, never a defect.
export function sendsData(source: string) {
  return writes.test(source) ? "yes" : forms.test(source) ? "maybe" : "no";
}
