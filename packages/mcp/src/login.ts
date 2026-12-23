import { path } from "@frontend-chaos/core";
import {
  loginCheck,
  prepareLogin,
  verifyLogin,
  withLoginWindow,
  verifyProject,
  type ProjectConfig,
} from "@frontend-chaos/reporter";
import { z } from "zod/v4";

const route = path.refine(
  (value) => !value.includes("?"),
  "Use a query-free local path.",
);
export const loginSchema = z.strictObject({
  action: z.enum(["start", "status", "wait", "cancel"]).default("start"),
  path: route.optional(),
  verify: route.optional(),
  ready: z.string().trim().min(1).max(1024).optional(),
  replace: z.boolean().default(false),
});
type Status =
  | "idle"
  | "opening"
  | "waiting"
  | "verifying"
  | "verified"
  | "cancelled"
  | "failed";
export function agentLogin(config: ProjectConfig) {
  const origin = new URL(config.origin).origin;
  let status: Status = "idle",
    message = "No login started.";
  let active: { controller: AbortController; done: Promise<void> } | undefined;
  const result = () => ({ origin, status, message });
  function update(next: Status, text: string) {
    status = next;
    message = text;
  }
  async function cancel() {
    active?.controller.abort();
    await active?.done;
  }
  async function call(args: z.output<typeof loginSchema>) {
    if (args.action === "cancel") await cancel();
    if (args.action === "wait" && active) {
      let timer: NodeJS.Timeout | undefined;
      try {
        await Promise.race([
          active.done,
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, 10000);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    }
    if (args.action !== "start" || active) return result();
    const start = route.parse(args.path ?? config.startPath ?? "/sign-in");
    prepareLogin(args.replace);
    const check = loginCheck(origin, start, args.verify, args.ready);
    if (!check)
      throw Error(
        "Provide verify (protected path) and ready (signed-in selector).",
      );
    const controller = new AbortController();
    const { signal } = controller;
    update(
      "opening",
      "Checking guest access. Call chaos_login with action wait.",
    );
    const done = withLoginWindow(
      config,
      start,
      check,
      signal,
      async (page, verifier) => {
        if (!verifier) throw Error("Verification unavailable");
        await verifyLogin(
          verifier,
          page,
          config,
          check,
          args.replace,
          undefined,
          (text, phase) => {
            if (!signal.aborted && phase !== "verified") update(phase, text);
          },
          signal,
        );
      },
    )
      .then(() =>
        update(
          "verified",
          "Session saved locally. Retry the original authorized tool with identical arguments.",
        ),
      )
      .catch((err: unknown) => {
        // Never return browser errors, URLs, storage or the login page to the model.
        const reason = err instanceof Error ? err.message : "";
        if (
          signal.aborted ||
          reason.startsWith("Cancelled") ||
          reason.includes("has been closed")
        )
          update("cancelled", "Login cancelled.");
        else if (reason.startsWith("The ready marker is visible before"))
          update(
            "failed",
            "Marker visible before sign-in. Choose a protected marker.",
          );
        else if (reason.startsWith("Verification timed out"))
          update(
            "failed",
            "Verification timed out. Check the protected path and marker.",
          );
        else
          update(
            "failed",
            "Could not open or verify login. Check local Chromium, desktop access and direct same-origin paths.",
          );
      })
      .finally(() => {
        active = undefined;
      });
    active = { controller, done };
    return result();
  }
  return { call, cancel };
}

export async function needsLogin(config: ProjectConfig) {
  try {
    await verifyProject({
      ...config,
      storageState: ".frontend-chaos/session/state.json",
    });
    return false;
  } catch (error) {
    if (error instanceof Error && /storageState|session/.test(error.message))
      return true;
    throw error;
  }
}
export function loginRequired(
  reason: "missing-or-invalid" | "sign-in-required",
) {
  return {
    status: "login_required",
    reason,
    next: "With authorization call chaos_login with path, verify and ready. Use replace only to refresh a saved session. Wait for verified, then retry the original request once.",
  };
}
