import { z } from "zod/v4";
export const path = z
  .string()
  .min(1)
  .max(2048)
  .regex(/^\/(?!\/)/)
  .refine((p) => !/[\\#\s]/.test(p));
