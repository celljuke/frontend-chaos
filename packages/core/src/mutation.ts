import { z } from "zod/v4";
import { parseScenario } from "./scenario.js";
type JsonValue = z.infer<ReturnType<typeof z.json>>;
const segment = z.union([
  z.number().int().nonnegative(),
  z
    .string()
    .min(1)
    .max(128)
    .refine((k) => !["__proto__", "prototype", "constructor"].includes(k)),
]);
export const mutationSchema = z.strictObject({
  id: z.string().min(1).max(80),
  path: z.array(segment).max(24),
  kind: z.enum([
    "remove",
    "null",
    "empty",
    "wrong-type",
    "unicode",
    "long",
    "duplicate",
    "reverse",
    "extreme",
    "replace",
  ]),
  value: z.json().optional(),
});
export function mutate(
  input: unknown,
  mutation: z.input<typeof mutationSchema>,
) {
  const plan = parseScenario(input),
    m = mutationSchema.parse(mutation);
  const response = plan.requests.find((r) => r.id === m.id)?.response;
  if (response?.kind !== "json" || [204, 205, 304].includes(response.status))
    throw Error("Mutation requires a JSON fixture with a body");
  const original = JSON.stringify(response.body);
  const holder: Record<string, JsonValue> = {
    body: structuredClone(response.body),
  };
  let parent = holder,
    key: string | number = "body";
  for (const part of m.path) {
    const v: JsonValue = parent[key];
    if (
      !v ||
      typeof v !== "object" ||
      Array.isArray(v) !== (typeof part === "number") ||
      !Object.hasOwn(v, part)
    )
      throw Error("Missing fixture path or invalid array index");
    parent = v as Record<string, JsonValue>;
    key = part;
  }
  const value = parent[key];
  switch (m.kind) {
    case "remove":
      if (!m.path.length) throw Error("Cannot remove root");
      if (Array.isArray(parent)) parent.splice(Number(key), 1);
      else delete parent[key];
      break;
    case "null":
      parent[key] = null;
      break;
    case "empty":
      parent[key] = Array.isArray(value)
        ? []
        : value && typeof value === "object"
          ? {}
          : "";
      break;
    case "wrong-type":
      parent[key] = typeof value === "string" ? 42 : "unexpected";
      break;
    case "unicode":
      parent[key] = "東京 • القاهرة • İzmir 🧭";
      break;
    case "long":
      parent[key] = "X".repeat(4096);
      break;
    case "extreme":
      parent[key] = Number.MAX_SAFE_INTEGER;
      break;
    case "duplicate":
    case "reverse":
      if (!Array.isArray(value) || !value.length)
        throw Error("Expected nonempty array");
      parent[key] =
        m.kind === "reverse" ? [...value].reverse() : [...value, ...value];
      break;
    case "replace":
      if (m.value === undefined) throw Error("Missing replacement");
      parent[key] = m.value;
      break;
  }
  response.body = holder.body;
  if (JSON.stringify(response.body) === original)
    throw Error("Mutation has no effect");
  return parseScenario(plan);
}
