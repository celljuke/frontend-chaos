import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { localOrigin, parseScenario } from "../src/index.js";
const plan = JSON.parse(readFileSync("scenarios/race-fixed.json"));
test("only loopback origins", () => {
  for (const url of [
    "https://example.com",
    "http://localhost.example.com",
    "file:///tmp",
    "http://127.0.0.1:3000/path",
    "http://localhost@evil.org",
  ])
    assert.throws(() => localOrigin(url));
  assert.equal(localOrigin("http://localhost:3000/"), "http://localhost:3000");
});
test("requires unique requests and explicit barriers", () => {
  assert.equal(parseScenario(plan).requests.length, 2);
  for (const patch of [
    { requests: [plan.requests[0], plan.requests[0]] },
    { steps: plan.steps.slice(2) },
    { steps: plan.steps.slice(0, 4) },
    { path: "//example.org" },
    { unexpected: true },
  ])
    assert.throws(() => parseScenario({ ...plan, ...patch }));
});
