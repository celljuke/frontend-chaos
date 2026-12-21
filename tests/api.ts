import { runScenario, type Scenario } from "frontend-chaos";
import type { Page } from "playwright";
const sample: Scenario = {
  name: "check",
  path: "/",
  expect: { selector: "main", maxIssues: 0 },
};
export const check = (page: Page) =>
  runScenario(page, "http://localhost:3000", sample);
import type { Plan, Method, RequestState, Log } from "frontend-chaos";
export const minimal: Plan = { name: "search", path: "/" };
export function describeRequest(method: Method, req: RequestState, log: Log) {
  return [method, req.state, log.event];
}
