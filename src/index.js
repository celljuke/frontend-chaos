import { parseScenario } from "./schema.js";
import { executePlan, openSession } from "./runtime.js";
export { parseScenario, schema } from "./schema.js";
export { localOrigin, decisions } from "./runtime.js";
export { stress, inspect } from "../extension/ui.js";
export async function runScenario(page, origin, input) {
  return executePlan(page, origin, parseScenario(input));
}
export async function startSession(page, origin, input) {
  const { schema, action, response, assertion } = await import("./schema.js");
  const plan = schema.omit({ expect: true }).parse(input);
  if (new Set(plan.requests.map((r) => r.id)).size !== plan.requests.length)
    throw Error("Duplicate request ID");
  const session = await openSession(page, origin, plan);
  return {
    ...session,
    step: (step, override) =>
      session.step(action.parse(step), response.optional().parse(override)),
    check: (e) => session.check(assertion.parse(e)),
  };
}
