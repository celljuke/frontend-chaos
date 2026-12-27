import { z } from "zod/v4";

// Validation errors print as JSON. Say the same in words.
export function problemOf(error: unknown, otherwise = "Something went wrong.") {
  if (error instanceof z.ZodError)
    return error.issues
      .slice(0, 3)
      .map(({ path, message, code }) =>
        code === "custom" || !path.length
          ? message
          : path.join(".") + ": " + message,
      )
      .join(" ");
  return error instanceof Error ? error.message : otherwise;
}
