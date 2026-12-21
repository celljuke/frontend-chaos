// Simulate a workspace whose Zod dependency exports v3 at the root.
// Scope the remapping to this child process and leave node_modules intact.
import { register } from "node:module";

register(
  "data:text/javascript," +
    encodeURIComponent(`
      export function resolve(specifier, context, next) {
        return next(specifier === "zod" ? "zod/v3" : specifier, context);
      }
    `),
);
