import { runScenario, type Scenario } from "frontend-chaos";
import type { Page } from "playwright";
const sample: Scenario = {
  name: "check",
  path: "/",
  expect: { selector: "main", maxIssues: 0 },
};
export const check = (page: Page) =>
  runScenario(page, "http://localhost:3000", sample);
