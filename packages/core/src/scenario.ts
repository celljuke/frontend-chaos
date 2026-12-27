import { z } from "zod/v4";
const str = z.string().min(1).max(2048);
const id = str.regex(/^[a-zA-Z0-9_-]{1,80}$/);
const selector = { selector: str };
import { path } from "./path.js";
export { path };
export {
  planScan,
  proposeScan,
  scanShape,
  scanSchema,
  type ScanInput,
} from "./scan.js";
const ms = z.number().int().min(0).max(30000);
const count = z.number().int().min(0).max(10000);
export const response = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("json"),
    status: z.number().int().min(200).max(599).default(200),
    body: z.json(),
  }),
  z.strictObject({
    kind: z.literal("abort"),
    error: z.enum(["failed", "timedout", "internetdisconnected"]),
  }),
  z.strictObject({ kind: z.literal("pass") }),
  z.strictObject({
    kind: z.literal("invalid-json"),
    status: z.number().int().min(200).max(599).default(200),
  }),
]);
export const rule = z
  .strictObject({
    id,
    url: path,
    trpc: str
      .max(160)
      .regex(/^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$/)
      .optional(),
    // One GraphQL address serves every operation, so a rule can name one.
    graphql: str
      .max(160)
      .regex(/^[A-Za-z_]\w*$/)
      .optional(),
    method: z.enum(["GET", "POST", "PUT", "DELETE", "PATCH"]).default("GET"),
    response,
    delayMs: ms.default(0),
    jitterMs: ms.default(0),
    failureRate: z.number().min(0).max(1).default(0),
  })
  .refine(
    (r) =>
      !r.trpc ||
      (r.method === "GET" && !/[?/]$/.test(r.url) && !r.url.includes("?")),
    "tRPC requires a GET endpoint without query or trailing slash",
  )
  .refine(
    (r) => !r.graphql || (r.method === "POST" && !r.trpc),
    "graphql names an operation sent as a POST",
  );
export const profile = z.enum([
  "expand",
  "rtl",
  "names",
  "images",
  "numbers",
  "empty",
  "zoom",
  "chaos",
  "tokens",
  "tags",
  "unicode",
  "dense",
  "narrow",
  "short",
  "combined",
]);
export const feed = z.strictObject({
  url: path,
  messages: z.array(z.string().max(65536)).max(100),
  intervalMs: ms.default(15),
  interrupt: z.boolean().default(false),
});
const offset = z.number().int().min(-20000).max(20000);
export const action = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("fill"), ...selector, value: z.string() }),
  z.strictObject({
    op: z.literal("click"),
    ...selector,
    // Keys held during the click, such as Shift to select a range.
    modifiers: z
      .array(z.enum(["Shift", "Alt", "ControlOrMeta"]))
      .min(1)
      .max(3)
      .optional(),
  }),
  // Two real clicks without waiting, so a control that locks itself is handled.
  z.strictObject({ op: z.literal("doubleClick"), ...selector }),
  z.strictObject({ op: z.literal("hover"), ...selector }),
  z.strictObject({ op: z.literal("select"), ...selector, value: z.string() }),
  z.strictObject({ op: z.literal("reload") }),
  z.strictObject({ op: z.literal("hold"), id }),
  z.strictObject({ op: z.literal("cancelled"), id }),
  z.strictObject({ op: z.literal("release"), id }),
  z.strictObject({
    op: z.literal("releaseTogether"),
    ids: z.array(id).min(2).max(16),
  }),
  z.strictObject({
    op: z.literal("wait"),
    ...selector,
    text: z.string().optional(),
  }),
  z.strictObject({ op: z.literal("stress"), ...selector, profile }),
  z.strictObject({
    op: z.literal("viewport"),
    width: z.number().int().min(200).max(3840),
    height: z.number().int().min(200).max(2160),
  }),
  z.strictObject({
    op: z.literal("upload"),
    ...selector,
    name: str.regex(/^[a-zA-Z0-9_.-]+$/),
    bytes: z.number().int().min(0).max(10485760),
    mime: str.default("text/plain"),
  }),
  // Without a selector the key goes to whatever has the focus.
  z.strictObject({
    op: z.literal("press"),
    selector: str.optional(),
    key: str,
  }),
  // Unlike fill, this never moves the focus. Text goes where a user would type.
  z.strictObject({ op: z.literal("type"), text: z.string().min(1).max(2048) }),
  z
    .strictObject({
      op: z.literal("scroll"),
      ...selector,
      x: offset.default(0),
      y: offset.default(0),
    })
    .refine((s) => s.x || s.y, "scroll needs x or y"),
  z
    .strictObject({
      op: z.literal("drag"),
      ...selector,
      to: str.optional(),
      by: z.strictObject({ x: offset, y: offset }).optional(),
    })
    .refine((s) => !s.to !== !s.by, "drag needs either to or by"),
]);
export const assertion = z.union([
  z.strictObject({
    ...selector,
    maxControlIssues: count.max(100),
    minSeverity: z.enum(["warning", "error"]).optional(),
    minControls: count.min(1),
    required: z.array(str).max(32).default([]),
  }),
  z.strictObject({ ...selector, text: z.string() }),
  z.strictObject({ ...selector, visible: z.boolean() }),
  z.strictObject({
    ...selector,
    maxIssues: count.max(
      100,
      "Layout budget exceeds 100. Use scan for measurement-only review.",
    ),
    minSeverity: z.enum(["warning", "error"]).optional(),
  }),
  z.strictObject({ url: path, method: rule.shape.method, count }),
  // What the user sees after the named write failed.
  z.strictObject({
    failedSave: id,
    // The message or page a successful save shows. It must stay hidden.
    success: str,
    // Needed when the error message is not recognized, such as other languages.
    error: str.optional(),
    // A button that must send the request again.
    retry: str.optional(),
  }),
]);
export const schema = z.strictObject({
  name: id,
  path,
  timeoutMs: ms.min(100).default(4000),
  seed: z.number().int().min(0).max(4294967295).default(42),
  streams: z.array(feed).max(10).default([]),
  sockets: z.array(feed).max(10).default([]),
  requests: z.array(rule).max(100).default([]),
  steps: z.array(action).max(300).default([]),
  expect: assertion,
  mask: z.array(str).default([]),
  files: z.array(str).default([]),
  // Leave these absent by default so saved scenario fingerprints stay valid.
  strict: z.boolean().optional(),
  // Answer undeclared saves with a made-up success that repeats what was sent.
  // They are blocked otherwise. Neither choice reaches the server.
  writes: z.enum(["block", "echo"]).optional(),
  // What to answer when the page asks, such as "Are you sure?".
  dialogs: z.enum(["dismiss", "accept"]).optional(),
});
export function parseScenario(input: unknown) {
  const plan = schema.parse(input);
  const ids = new Map(plan.requests.map((r) => [r.id, "new"]));
  if (ids.size !== plan.requests.length)
    throw Error("Use distinct request IDs");
  for (const r of plan.requests)
    if (r.method !== "GET" && r.response.kind === "pass")
      throw Error("Only GET can pass through");
  for (const s of plan.steps) {
    if (s.op === "releaseTogether") {
      for (const request of s.ids) {
        if (ids.get(request) !== "held")
          throw Error("Concurrent release needs distinct held requests");
        ids.set(request, "released");
      }
      continue;
    }
    if (!("id" in s)) continue;
    if (ids.get(s.id) !== (s.op === "hold" ? "new" : "held"))
      throw Error("Invalid hold/release order: " + s.id);
    ids.set(s.id, s.op === "hold" ? "held" : "released");
  }
  // An empty or unloaded page also hides everything.
  if (
    "visible" in plan.expect &&
    !plan.expect.visible &&
    !plan.steps.some((s) => s.op === "wait")
  )
    throw Error("Add a wait step before expecting something to be hidden");
  if ("failedSave" in plan.expect) {
    const { failedSave } = plan.expect;
    const save = plan.requests.find((r) => r.id === failedSave);
    if (
      !save ||
      save.method === "GET" ||
      !(
        save.response.kind === "abort" ||
        (save.response.kind === "json" && save.response.status >= 400)
      )
    )
      throw Error(
        "failedSave needs the id of a POST, PUT, PATCH or DELETE request that aborts or answers with status 400 or higher",
      );
    if (!plan.steps.some((s) => s.op === "release" && s.id === failedSave))
      throw Error("Hold and release the request named in failedSave");
  }
  if ([...ids.values()].some((x) => x !== "released"))
    throw Error("Hold and release or confirm cancellation of every request");
  return plan;
}

export { suggest } from "./suggest.js";
// Only a session may send saves to a server. A saved scenario would repeat them.
export const sessionSchema = schema.omit({ expect: true }).extend({
  writes: z.enum(["block", "echo", "real"]).optional(),
});
export type Scenario = z.input<typeof schema>;
export type Plan = z.output<typeof sessionSchema>;
export type Action = z.output<typeof action>;
export type Assertion = z.output<typeof assertion>;
export type Reply = z.output<typeof response>;
export type Rule = z.output<typeof rule>;
export type Feed = z.output<typeof feed>;
export type Profile = z.output<typeof profile>;
export { fixture, fixtureSchema } from "./fixtures.js";
