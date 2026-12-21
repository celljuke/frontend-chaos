import { z } from "zod/v4";
import { path } from "./path.js";
const selector = z.string().trim().min(1).max(1024);
const operation = z.string().regex(/^[a-zA-Z_]\w*(?:\.\w+)*$/);
export const scanShape = {
  path,
  ready: selector.optional(),
  auth: z.boolean().optional(),
  profiles: z
    .array(z.enum(["desktop", "mobile", "expand", "rtl", "zoom"]))
    .min(1)
    .max(5)
    .optional(),
  screenshot: z.boolean().optional(),
  mask: z.array(selector).max(30).optional(),
  trpc: operation.optional(),
  graphql: operation.optional(),
  api: path.optional(),
  endpoint: path.optional(),
  timeoutMs: z.number().int().min(250).max(30000).optional(),
  expect: selector.optional(),
  text: z.string().max(2048).optional(),
};
export const scanSchema = z.strictObject(scanShape).superRefine((v, ctx) => {
  const error = (message: string) => ctx.addIssue({ code: "custom", message });
  if ([v.trpc, v.graphql, v.api].filter(Boolean).length > 1)
    error("Choose one of trpc, graphql or api per scan.");
  if (v.endpoint && !(v.graphql || v.trpc))
    error("endpoint requires trpc or graphql.");
  if (v.endpoint?.includes("?"))
    error("Use the endpoint path without query parameters.");
  if (!!v.expect !== (v.text !== undefined))
    error("Provide both expect and text.");
  if (v.expect && (!v.ready || v.ready === v.expect))
    error("An assertion needs a separate ready selector.");
  if (v.auth && !v.ready)
    error("Use a ready selector visible only after sign-in.");
  if (v.profiles && new Set(v.profiles).size !== v.profiles.length)
    error("Choose distinct profiles.");
});
export type ScanInput = z.infer<typeof scanSchema>;
export function planScan(raw: unknown) {
  const input = scanSchema.parse(raw);
  const profiles = input.profiles ?? ["desktop", "mobile", "expand"];
  const checks = profiles.map((name) => ({
    name,
    width: name === "mobile" ? 375 : 1280,
    stress: name === "desktop" || name === "mobile" ? undefined : name,
  }));
  return {
    input,
    checks: [
      ...checks,
      ...(input.api || input.trpc || input.graphql
        ? [{ name: "retry-503" as const, width: 1280, stress: undefined }]
        : []),
    ],
  };
}
