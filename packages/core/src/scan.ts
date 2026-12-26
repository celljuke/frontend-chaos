import { z } from "zod/v4";
import { path } from "./path.js";
const selector = z.string().trim().min(1).max(1024);
const operation = z.string().regex(/^[a-zA-Z_]\w*(?:\.\w+)*$/);
export const scanShape = {
  path,
  depth: z
    .enum(["quick", "standard", "deep", "mobile", "tablet", "desktop"])
    .optional(),
  height: z.number().int().min(240).max(2160).optional(),
  readyFailureLimit: z.number().int().min(0).max(20).optional(),
  repeat: z.number().int().min(1).max(5).optional(),
  keyboard: z.boolean().optional(),
  activation: z
    .strictObject({
      trigger: selector,
      dialog: selector,
      key: z.enum(["Enter", "Space"]),
    })
    .optional(),
  virtualized: z.boolean().optional(),
  windowScreenshots: z.boolean().optional(),
  maxRows: z.number().int().min(1).max(500).optional(),
  controlsOnly: z.boolean().optional(),
  loading: selector.optional(),
  errorMarker: selector.optional(),
  fault: z
    .enum([
      "400",
      "401",
      "403",
      "404",
      "429",
      "500",
      "502",
      "503",
      "504",
      "timeout",
      "offline",
      "empty",
      "invalid",
      "partial",
    ])
    .optional(),
  failures: z.number().int().min(1).max(5).optional(),
  maxProbes: z.number().int().min(0).max(24).optional(),
  ready: selector.optional(),
  auth: z.boolean().optional(),
  profiles: z
    .array(
      z.enum([
        "desktop",
        "mobile",
        "expand",
        "rtl",
        "zoom",
        "names",
        "numbers",
        "images",
        "empty",
        "tokens",
        "tags",
        "unicode",
        "dense",
        "narrow",
        "short",
        "combined",
      ]),
    )
    .min(1)
    .max(16)
    .optional(),
  widths: z
    .union([
      z.literal("auto"),
      z.array(z.number().int().min(240).max(3840)).min(1).max(16),
    ])
    .optional(),
  screenshot: z.boolean().optional(),
  mask: z.array(selector).max(30).optional(),
  trpc: operation.optional(),
  graphql: operation.optional(),
  api: path.optional(),
  endpoint: path.optional(),
  // How the api request is sent. A GraphQL query is found in both.
  method: z.enum(["GET", "POST"]).optional(),
  // A loopback API listed in allowOrigins, and query keys that change per load.
  apiOrigin: z.string().url().optional(),
  ignoreQuery: z.array(z.string().min(1).max(200)).max(20).optional(),
  networkOnly: z.boolean().optional(),
  slowMs: z.number().int().min(1).max(10000).optional(),
  timeoutMs: z.number().int().min(250).max(30000).optional(),
  expect: selector.optional(),
  text: z.string().max(2048).optional(),
};
export const scanSchema = z.strictObject(scanShape).superRefine((v, ctx) => {
  const error = (message: string) => ctx.addIssue({ code: "custom", message });
  if (
    v.windowScreenshots &&
    (!v.virtualized || !(v.screenshot || v.controlsOnly))
  )
    error(
      "windowScreenshots requires virtualized and screenshot or controlsOnly.",
    );
  if ([v.trpc, v.graphql, v.api].filter(Boolean).length > 1)
    error("Choose one of trpc, graphql or api per scan.");
  if (
    (v.fault || v.failures || v.loading || v.errorMarker) &&
    !(v.trpc || v.graphql || v.api)
  )
    error("Network options require a read operation.");
  if (v.activation && (!v.keyboard || v.auth))
    error(
      "Dialog activation requires keyboard and an anonymous synthetic fixture.",
    );
  if (v.apiOrigin && !(v.api || v.graphql))
    error("apiOrigin requires api or graphql.");
  if ((v.ignoreQuery || v.method) && !v.api)
    error("ignoreQuery and method require api.");
  if (v.networkOnly && !(v.trpc || v.graphql || v.api))
    error("networkOnly requires a read operation.");
  if (v.endpoint && !(v.graphql || v.trpc))
    error("endpoint requires trpc or graphql.");
  if (v.endpoint?.includes("?"))
    error("Use the endpoint path without query parameters.");
  if (!!v.expect !== (v.text !== undefined))
    error("Provide both expect and text.");
  if (v.expect && (!v.ready || v.ready === v.expect))
    error("An assertion needs a separate ready selector.");
  if (
    v.expect &&
    v.profiles &&
    !v.profiles.some((p) => p === "desktop" || p === "mobile")
  )
    error("Include desktop or mobile to check declared text before stress.");
  if (v.slowMs && !(v.trpc || v.api || v.graphql))
    error("A slow check requires a network operation.");
  if (v.slowMs && v.slowMs >= (v.timeoutMs ?? 15000))
    error("Delay must be shorter than the timeout.");
  if (v.auth && !v.ready)
    error("Use a ready selector visible only after sign-in.");
  if (Array.isArray(v.widths) && new Set(v.widths).size !== v.widths.length)
    error("Choose distinct widths.");
  if (v.profiles && new Set(v.profiles).size !== v.profiles.length)
    error("Choose distinct profiles.");
});
export type ScanInput = z.infer<typeof scanSchema>;
export function planScan(raw: unknown) {
  const input = scanSchema.parse(raw);
  if (input.controlsOnly) input.screenshot = true;
  const presets = {
    quick: [375, 1280],
    mobile: [320, 375, 390, 640, 667, 812],
    tablet: [768, 820, 912, 1024],
    desktop: [1024, 1280, 1440, 1536, 1920],
  };
  if (input.depth && input.depth in presets && !input.widths)
    input.widths = presets[input.depth as keyof typeof presets];
  if (input.depth && !input.profiles)
    input.profiles =
      input.depth === "deep"
        ? ["desktop", "expand", "zoom", "rtl"]
        : input.depth === "standard"
          ? undefined
          : ["desktop"];
  const profiles = input.profiles ?? ["desktop", "mobile", "expand"];
  const automatic =
    input.widths === "auto" ||
    ((!input.profiles || input.depth === "deep") && !input.widths);
  const widths = Array.isArray(input.widths)
    ? input.widths
    : automatic
      ? [320, 640, 768, 820, 1024]
      : [];
  const checks = profiles
    .map((name) => ({
      name: String(name),
      width: name === "mobile" ? 375 : 1280,
      stress: name === "desktop" || name === "mobile" ? undefined : name,
    }))
    .filter(() => !Array.isArray(input.widths));
  const modes =
    input.profiles ??
    (Array.isArray(input.widths)
      ? (["desktop", "expand", "rtl", "zoom"] as const)
      : (["desktop"] as const));
  const extras = (width: number) => {
    for (const profile of modes) {
      const stress =
        profile === "desktop" || profile === "mobile" ? undefined : profile;
      if (!checks.some((c) => c.width === width && c.stress === stress))
        checks.push({
          name: (stress ?? "normal") + "-" + width,
          width,
          stress,
        });
    }
  };
  widths.forEach(extras);
  return {
    input,
    automatic,
    checks: [
      ...(input.networkOnly ? [] : checks),
      ...(input.slowMs
        ? [{ name: "slow" as const, width: 1280, stress: undefined }]
        : []),
      // An empty or partial reply is not an error, so a page need not show one.
      ...((input.api || input.trpc || input.graphql) &&
      input.fault !== "empty" &&
      input.fault !== "partial"
        ? [
            {
              name: "fails-" + (input.fault ?? "503"),
              width: 1280,
              stress: undefined,
            },
          ]
        : []),
      ...(input.api || input.trpc || input.graphql
        ? [
            {
              name: "retry-" + (input.fault ?? "503"),
              width: 1280,
              stress: undefined,
            },
          ]
        : []),
    ],
  };
}

// The agent supplies a short sanitized excerpt. Only infer unambiguous read
// operations. Never execute source, write a plan, or return the excerpt.
export function proposeScan({
  source = "",
  ...requested
}: ScanInput & { source?: string }) {
  const unique = (expression: RegExp) => [
    ...new Set(Array.from(source.matchAll(expression), (m) => m[1])),
  ];
  const procedures = unique(
    /\btrpc\.([a-zA-Z_]\w*(?:\.\w+)*)\.(?:useQuery|useInfiniteQuery)\s*\(/g,
  );
  const queries = unique(/\bquery\s+([a-zA-Z_]\w*)\s*[(\{]/g);
  const markers = unique(/\bdata-testid\s*=\s*["']([a-zA-Z0-9_-]{1,80})["']/g);
  const input = { ...requested };
  if (
    !input.trpc &&
    !input.graphql &&
    !input.api &&
    procedures.length + queries.length === 1
  ) {
    if (procedures.length) input.trpc = procedures[0];
    else input.graphql = queries[0];
  }
  if (!input.ready && markers.length === 1)
    input.ready = '[data-testid="' + markers[0] + '"]';
  return { ...planScan(input), candidates: { procedures, queries, markers } };
}
