import { z } from "zod/v4";
export const fixtureSchema = z.strictObject({
  count: z.number().int().min(1).max(500),
  seed: z.number().int().default(42),
  fields: z
    .record(
      z
        .string()
        .regex(/^(?!constructor$|prototype$|__proto__$)[a-zA-Z][\w-]{0,63}$/),
      z.enum([
        "long-text",
        "many-tags",
        "long-name",
        "long-label",
        "hash",
        "url",
        "number",
        "empty",
        "null",
        "date",
        "unicode",
        "id",
      ]),
    )
    .refine((v) => Object.keys(v).length > 0 && Object.keys(v).length <= 24),
});
export function fixture(input: z.input<typeof fixtureSchema>) {
  const { fields, count, seed } = fixtureSchema.parse(input);
  let state = seed | 0;
  const next = () =>
    (state = (Math.imul(1664525, state) + 1013904223) | 0) >>> 0;
  return Array.from({ length: count }, (_, i) =>
    Object.fromEntries(
      Object.entries(fields).map(([k, v]) => {
        const n = next();
        const values = {
          "long-text": ("Synthetic record " + n + " ").repeat(12),
          "many-tags": Array.from(
            { length: 12 },
            (_, j) => "tag-" + j + "-" + n,
          ),
          "long-name": "Alexandria International Operations " + n,
          "long-label": "Awaiting additional information " + n,
          hash: n.toString(16).padStart(8, "0").repeat(8),
          url: "https://example.invalid/" + "x".repeat(120) + n,
          number: n * 1000,
          empty: "",
          null: null,
          date: new Date(Date.UTC(2025, 0, (n % 365) + 1)).toISOString(),
          unicode: "東京 • القاهرة • İzmir 🧭 " + n,
          id: i + 1,
        };
        return [k, values[v]];
      }),
    ),
  );
}
