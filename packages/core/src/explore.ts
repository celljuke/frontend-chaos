import { z } from "zod/v4";
import { parseScenario, profile, schema } from "./scenario.js";
import { faultSchema, schedule } from "./schedules.js";
import { mutationSchema, mutate } from "./mutation.js";

export const exploration = z.strictObject({
  scenario: schema,
  auth: z.boolean().default(false),
  faults: z.array(faultSchema).max(24).default([]),
  mutations: z.array(mutationSchema).max(24).default([]),
  autoPayloads: z.boolean().default(false),
  widths: z
    .array(z.number().int().min(200).max(3840))
    .min(1)
    .max(16)
    .optional(),
  profiles: z
    .array(z.union([profile, z.literal("normal")]))
    .min(1)
    .max(12)
    .optional(),
  height: z.number().int().min(200).max(2160).default(800),
  repeat: z.number().int().min(2).max(4).default(2),
  screenshot: z.boolean().default(false),
  limit: z.number().int().min(1).max(64).default(32),
});

// Vary one input at a time. Do not conflate an unavailable endpoint with a layout failure.
export function explore(input: unknown) {
  const cfg = exploration.parse(input),
    base = parseScenario(cfg.scenario);
  if (cfg.auth && !base.steps.some((s) => s.op === "wait"))
    throw Error("Authenticated campaigns require a wait for protected content");
  const cases: { label: string; scenario: typeof base }[] = [];
  const seen = new Set<string>();
  let bytes = 0;
  function add(label: string, scenario: typeof base) {
    const key = JSON.stringify(scenario);
    if (seen.has(key)) return;
    if (cases.length >= cfg.limit)
      throw Error(
        "Exploration limit exceeded. Narrow the matrix or raise limit (max 64).",
      );
    bytes += key.length;
    if (bytes > 4000000)
      throw Error("Exploration exceeds total fixture budget");
    seen.add(key);
    scenario.name = base.name.slice(0, 65) + "-case-" + cases.length;
    cases.push({ label, scenario });
  }
  add("baseline", structuredClone(base));
  for (const f of cfg.faults)
    add(
      f.kind + " " + ("id" in f ? f.id : f.order) + " " + cases.length,
      schedule(base, f),
    );
  for (const m of cfg.mutations)
    add(m.kind + " " + m.id + " " + cases.length, mutate(base, m));
  if (cfg.autoPayloads) {
    let generated = 0;
    for (const r of base.requests) {
      if (
        r.response.kind !== "json" ||
        [204, 205, 304].includes(r.response.status)
      )
        continue;
      const visit = (v: unknown, path: (string | number)[]) => {
        if (generated >= 12 || path.length > 6) return;
        const kinds: z.input<typeof mutationSchema>["kind"][] = Array.isArray(v)
          ? v.length
            ? ["empty", "duplicate"]
            : ["wrong-type"]
          : typeof v === "string"
            ? ["long", "unicode", "null"]
            : typeof v === "number"
              ? ["extreme", "wrong-type"]
              : v === null
                ? ["wrong-type"]
                : ["null"];
        for (const kind of kinds) {
          if (generated >= 12) return;
          if (
            (kind === "long" && v === "X".repeat(4096)) ||
            (kind === "unicode" && v === "東京 • القاهرة • İzmir 🧭") ||
            (kind === "extreme" && v === Number.MAX_SAFE_INTEGER)
          )
            continue;
          add(
            "auto " + kind + " " + r.id + " " + generated++,
            mutate(base, { id: r.id, path, kind }),
          );
        }
        if (Array.isArray(v)) {
          if (v.length) visit(v[0], [...path, 0]);
        } else if (v && typeof v === "object")
          for (const k of Object.keys(v).slice(0, 12)) {
            if (
              !k ||
              k.length > 128 ||
              ["__proto__", "prototype", "constructor"].includes(k)
            )
              continue;
            visit((v as Record<string, unknown>)[k], [...path, k]);
          }
      };
      visit(r.response.body, []);
    }
    if (!generated) throw Error("No JSON fixture to explore");
  }
  if (
    cfg.widths ||
    cfg.profiles ||
    (("maxIssues" in base.expect || "maxControlIssues" in base.expect) &&
      cases.length === 1)
  ) {
    if (base.steps.some((s) => s.op === "viewport"))
      throw Error("Choose matrix widths or a scenario viewport");
    const profiles =
      cfg.profiles ??
      ("maxIssues" in base.expect || "maxControlIssues" in base.expect
        ? (["normal", "expand", "rtl", "zoom"] as const)
        : (["normal"] as const));
    for (const width of cfg.widths ?? [320, 375, 768, 1024, 1280])
      for (const p of profiles) {
        const variant = structuredClone(base);
        variant.steps.unshift({ op: "viewport", width, height: cfg.height });
        if (p !== "normal")
          variant.steps.push({ op: "stress", selector: "body", profile: p });
        add(p + " " + width + "px", parseScenario(variant));
      }
  }
  return {
    cases,
    auth: cfg.auth,
    repeat: cfg.repeat,
    screenshot: cfg.screenshot,
  };
}
