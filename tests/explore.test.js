import { test, expect } from "vitest";
import {
  explore,
  mutate,
  schedule,
  parseScenario,
} from "../dist/packages/core/src/index.js";
const scenario = {
  name: "race",
  path: "/",
  requests: ["first", "last"].map((id) => ({
    id,
    url: "/" + id,
    response: { kind: "json", body: { items: [{ title: "safe" }] } },
  })),
  steps: [
    { op: "hold", id: "first" },
    { op: "hold", id: "last" },
    { op: "release", id: "first" },
    { op: "release", id: "last" },
  ],
  expect: { selector: "main", text: "done" },
};
test("barriers require distinct held requests and preserve waits", () => {
  const ids = ["first", "last"];
  const change = { kind: "race", ids, order: "reverse" };
  expect(schedule(scenario, change).steps.at(-1).id).toBe("first");
  expect(
    schedule(scenario, { ...change, order: "concurrent" }).steps.at(-1),
  ).toEqual({ op: "releaseTogether", ids });
  expect(() =>
    parseScenario({ ...scenario, steps: [{ op: "releaseTogether", ids }] }),
  ).toThrow(/held/);
  const steps = [...scenario.steps];
  steps.splice(3, 0, { op: "wait", selector: "main", text: "done" });
  expect(() => schedule({ ...scenario, steps }, change)).toThrow(/adjacent/);
});
test("retry schedule inserts failures before the original reply", () => {
  const retry = schedule(scenario, {
    id: "first",
    kind: "retry",
    status: 503,
    failures: 2,
  });
  expect(retry.requests.map((r) => r.response.status)).toEqual([
    503, 503, 200, 200,
  ]);
  expect(retry.steps.slice(3, 7).map((s) => s.op)).toEqual([
    "hold",
    "release",
    "hold",
    "release",
  ]);
});
test("mutations never traverse prototypes or change the source", () => {
  const m = { id: "first", path: ["items", 0, "title"], kind: "remove" };
  expect(mutate(scenario, m).requests[0].response.body.items).toEqual([{}]);
  for (const path of [
    ["__proto__"],
    ["constructor"],
    ["items", 1],
    ["items", "length"],
  ])
    expect(() => mutate(scenario, { ...m, path })).toThrow();
  expect(scenario.requests[0].response.body.items[0].title).toBe("safe");
});
test("matrix is bounded, deterministic, and preserves assertions", () => {
  const config = {
    scenario,
    widths: [320, 320, 1280],
    profiles: ["normal", "zoom"],
    autoPayloads: true,
    faults: [{ kind: "invalid-json", id: "last" }],
  };
  const result = explore(config);
  expect(result).toEqual(explore(config));
  expect(result.cases.filter((c) => c.label.endsWith("px"))).toHaveLength(4);
  expect(
    result.cases.every(
      (c) =>
        JSON.stringify(c.scenario.expect) === JSON.stringify(scenario.expect),
    ),
  ).toBe(true);
  expect(() => explore({ ...config, limit: 2 })).toThrow(/limit/);
  expect(
    explore({
      scenario: { ...scenario, expect: { selector: "body", maxIssues: 0 } },
    }).cases,
  ).toHaveLength(21);
});

import { classify } from "../dist/packages/reporter/src/campaign.js";
test("changed failure signatures and errors never count as stable failures", () => {
  const failure = {
    status: "fail",
    actual: 1,
    issues: [{ kind: "covered", location: "toolbar" }],
  };
  expect(classify([failure, failure])).toBe("fail");
  expect(classify([failure, { ...failure, actual: 2 }])).toBe("intermittent");
  expect(classify([failure, { status: "pass" }])).toBe("intermittent");
  expect(classify([failure, { status: "error" }])).toBe("incomplete");
});
