import { z } from "zod/v4";
import { parseScenario, type Action } from "./scenario.js";
const target = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
export const faultSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("delay"),
    id: target,
    ms: z.number().int().min(1).max(30000),
  }),
  z.strictObject({
    kind: z.literal("abort"),
    id: target,
    error: z.enum(["timedout", "internetdisconnected", "failed"]),
  }),
  z.strictObject({ kind: z.literal("invalid-json"), id: target }),
  z.strictObject({
    kind: z.literal("http"),
    id: target,
    status: z.number().int().min(400).max(599),
  }),
  z.strictObject({
    kind: z.literal("retry"),
    id: target,
    status: z.number().int().min(400).max(599),
    failures: z.number().int().min(1).max(5),
  }),
  z.strictObject({
    kind: z.literal("race"),
    ids: z.array(target).min(2).max(8),
    order: z.enum(["forward", "reverse", "concurrent"]),
  }),
]);
export function schedule(input: unknown, change: z.input<typeof faultSchema>) {
  const plan = parseScenario(input),
    f = faultSchema.parse(change);
  if (f.kind === "race") {
    const positions = plan.steps.flatMap((s, i) =>
      s.op === "release" && f.ids.includes(s.id) ? [i] : [],
    );
    const start = positions[0];
    if (
      new Set(f.ids).size !== f.ids.length ||
      positions.length !== f.ids.length ||
      positions.some((v, i) => v !== start + i)
    )
      throw Error(
        "Race needs distinct adjacent releases. Keep waits outside the release block.",
      );
    const ids = f.order === "reverse" ? [...f.ids].reverse() : f.ids;
    const replacement: Action[] =
      f.order === "concurrent"
        ? [{ op: "releaseTogether", ids }]
        : ids.map((id) => ({ op: "release", id }));
    plan.steps.splice(start, ids.length, ...replacement);
  } else {
    const i = plan.requests.findIndex((r) => r.id === f.id),
      rule = plan.requests[i];
    const at = plan.steps.findIndex((s) => s.op === "release" && s.id === f.id);
    if (!rule || at < 0) throw Error("Fault needs a released request");
    if (f.kind === "delay") rule.delayMs = f.ms;
    else if (f.kind === "retry") {
      if (
        rule.method !== "GET" ||
        plan.requests.filter(
          (r) =>
            r.url === rule.url &&
            r.trpc === rule.trpc &&
            r.method === rule.method,
        ).length !== 1
      )
        throw Error("Retry requires a single GET rule for this URL");
      const success = rule.response;
      if (success.kind !== "json" || success.status >= 300)
        throw Error("Retry needs a successful JSON fixture");
      const failure = {
        kind: "json" as const,
        status: f.status,
        body: { error: "Injected failure" },
      };
      rule.response = failure;
      rule.failureRate = 0;
      for (let n = 1; n <= f.failures; n++) {
        const id = "retry_" + i + "_" + n;
        plan.requests.splice(i + n, 0, {
          ...rule,
          id,
          response: n === f.failures ? success : failure,
        });
        plan.steps.splice(
          at + 1 + 2 * (n - 1),
          0,
          { op: "hold", id },
          { op: "release", id },
        );
      }
    } else {
      rule.failureRate = 0;
      rule.response =
        f.kind === "abort"
          ? { kind: "abort", error: f.error }
          : f.kind === "invalid-json"
            ? { kind: "invalid-json", status: 200 }
            : {
                kind: "json",
                status: f.status,
                body: { error: "Injected failure" },
              };
    }
  }
  return parseScenario(plan);
}
