import type { Page } from "playwright";
import {
  parseScenario,
  sessionSchema,
  action,
  response,
  assertion,
  type Scenario,
  type rule,
  type feed,
} from "@frontend-chaos/core";
import type { z } from "zod/v4";
import { executePlan, openSession } from "./runtime.js";
export type { SaveProblem } from "./failed-save.js";
export { beforeSave, judgeFailedSave } from "./failed-save.js";
export {
  parseScenario,
  schema,
  type Scenario,
  type Profile,
} from "@frontend-chaos/core";
export { localOrigin, decisions } from "@frontend-chaos/network";
export { stress, inspect, summarize, type Issue } from "@frontend-chaos/ui";
export type Plan = z.input<typeof sessionSchema>;
export type Action = z.input<typeof action>;
export type Rule = z.input<typeof rule>;
export type Method = NonNullable<Rule["method"]>;
export type Assertion = z.input<typeof assertion>;
export type Feed = z.input<typeof feed>;
export type Reply = z.input<typeof response>;
export type Log = Report["timeline"][number];
export type RequestState = ReturnType<
  Awaited<ReturnType<typeof startSession>>["summary"]
>[number];
export type Report = Awaited<ReturnType<typeof executePlan>>;
export async function runScenario(page: Page, origin: string, input: Scenario) {
  return executePlan(page, origin, parseScenario(input));
}
export async function startSession(
  page: Page,
  origin: string,
  input: z.input<typeof sessionSchema>,
) {
  const plan = sessionSchema.parse(input);
  if (new Set(plan.requests.map((r) => r.id)).size !== plan.requests.length)
    throw Error("Duplicate request ID");
  const session = await openSession(page, origin, plan);
  return {
    ...session,
    step: (s: z.input<typeof action>, override?: z.input<typeof response>) =>
      session.step(action.parse(s), response.optional().parse(override)),
    check: (e: z.input<typeof assertion>) => session.check(assertion.parse(e)),
  };
}
export { fixture } from "@frontend-chaos/core";
export { measureControls } from "@frontend-chaos/ui";
export { schedule } from "@frontend-chaos/core";
export { mutate } from "@frontend-chaos/core";
export { explore } from "@frontend-chaos/core";
