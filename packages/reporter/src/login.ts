import {
  existsSync,
  mkdirSync,
  writeFileSync,
  renameSync,
  unlinkSync,
  readFileSync,
} from "node:fs";
import { randomUUID } from "node:crypto";

import {
  chromium,
  type Browser,
  type Page,
  type BrowserContext,
} from "playwright";
import {
  createLoginPage,
  createVerificationPage,
  scopedState,
  verifyProject,
  navigationHint,
  type ProjectConfig,
} from "./project.js";
import { checkPath } from "./check-path.js";
import { path } from "@frontend-chaos/core";

const dir = ".frontend-chaos/session";
const file = dir + "/state.json";
export function prepareLogin(replace: boolean) {
  checkPath(file);
  checkPath(dir + "/.gitignore");
  if (!replace && existsSync(file))
    throw Error("A saved session exists. Pass --replace to refresh it.");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const ignore = dir + "/.gitignore";
  if (!existsSync(ignore))
    writeFileSync(ignore, "*\n", { flag: "wx", mode: 0o600 });
  if (readFileSync(ignore, "utf8").trim() !== "*")
    throw Error("Expected a private session directory ignored by Git.");
}
export async function storeSession(
  context: BrowserContext,
  origin: string,
  replace: boolean,
  check?: LoginCheck,
  signal?: AbortSignal,
) {
  const state = scopedState(await context.storageState(), new URL(origin));
  signal?.throwIfAborted();
  prepareLogin(replace);
  const dest = replace ? dir + "/" + randomUUID() : file;
  writeFileSync(
    dest,
    JSON.stringify({
      ...state,
      frontendChaosOrigin: origin,
      frontendChaosLogin: check,
    }),
    { flag: "wx", mode: 0o600 },
  );
  if (replace) renameSync(dest, file);
}
export function logout() {
  checkPath(file);
  if (existsSync(file)) unlinkSync(file);
  console.log("Local login state removed. Server sessions are unchanged.");
}
export type LoginCheck = { start: string; target: string; ready: string };
export function loginCheck(
  origin: string,
  start: string,
  target?: string,
  ready?: string,
  manual = false,
): LoginCheck | undefined {
  if (manual && target) throw Error("Choose --manual or --verify.");
  if (manual) return;
  if (target === undefined && !ready && existsSync(file)) {
    checkPath(file);
    let saved;
    try {
      saved = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      return;
    }
    const last = saved?.frontendChaosLogin;
    if (saved?.frontendChaosOrigin !== origin || last?.start !== start) return;
    target = last.target;
    ready = last.ready;
  }
  if (target === undefined) return;
  if (
    !path.safeParse(target).success ||
    target.includes("?") ||
    new URL(target, origin).pathname === new URL(start, origin).pathname
  )
    throw Error(
      "Use --verify with a different local protected path without query parameters.",
    );
  if (typeof ready !== "string" || !ready.trim() || ready.length > 1024)
    throw Error("Provide --ready with a marker visible only after sign-in.");
  return { start, target, ready };
}

async function protectedContent(
  page: Page,
  origin: string,
  check: LoginCheck,
  timeout: number,
) {
  const url = new URL(check.target, origin);
  const response = await page
    .goto(url.href, { waitUntil: "domcontentloaded", timeout: 15000 })
    .catch(() => {
      if (navigationHint(page)?.startsWith("Redirect blocked")) return null;
      throw Error(
        "Verification page unavailable. Check your development server and --verify.",
      );
    });
  if (!response || [401, 403].includes(response.status())) return false;
  if (!response.ok())
    throw Error(
      "Check --verify. The page returned HTTP " + response.status() + ".",
    );
  const marker = page.locator(check.ready).filter({ visible: true }).first();
  await marker.waitFor({ state: "visible", timeout }).catch(() => {});
  if (!(await marker.isVisible())) return false;
  await page.waitForTimeout(300);
  const current = new URL(page.url());
  return (
    current.origin === origin &&
    current.pathname === url.pathname &&
    (await marker.isVisible()) &&
    !(await page
      .locator("input[type=password]")
      .filter({ visible: true })
      .count())
  );
}

export async function checkAnonymous(
  browser: Browser,
  config: ProjectConfig,
  check: LoginCheck,
) {
  const guest = await createVerificationPage(browser, config);
  try {
    if (
      await protectedContent(guest, new URL(config.origin).origin, check, 2000)
    )
      throw Error(
        "The ready marker is visible before sign-in. Choose a protected marker.",
      );
  } finally {
    await guest.close();
  }
}

export async function verifyLogin(
  browser: Browser,
  page: Page,
  config: ProjectConfig,
  check: LoginCheck,
  replace: boolean,
  timeout = 300000,
  notify: (
    message: string,
    phase: "waiting" | "verifying" | "verified",
  ) => void = () => {},
  signal?: AbortSignal,
) {
  const origin = new URL(config.origin).origin;
  let submissions = 0,
    previous = "",
    lastTry = 0;
  const end = Date.now() + timeout;
  const submitted = (r: import("playwright").Response) => {
    if (r.request().method() === "POST" && r.ok()) submissions++;
  };
  page.on("response", submitted);
  notify(
    "Sign in in the browser. Verification and saving are automatic, even if the page stays on sign-in. Close the sign-in window to cancel.",
    "waiting",
  );
  try {
    while (!page.isClosed() && Date.now() < end) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      if (page.isClosed()) break;
      if (
        !submissions &&
        new URL(page.url()).pathname === new URL(check.start, origin).pathname
      )
        continue;
      const state = await page.context().storageState();
      let snapshot;
      try {
        snapshot = scopedState(state, new URL(origin));
      } catch {
        continue;
      }
      const key = JSON.stringify([submissions, snapshot]);
      if (key === previous && Date.now() - lastTry < 15000) continue;
      previous = key;
      lastTry = Date.now();
      notify(
        "Checking protected content in a fresh browser context...",
        "verifying",
      );
      const probe = await createVerificationPage(browser, config, snapshot);
      try {
        if (await protectedContent(probe, origin, check, 10000)) {
          if (signal?.aborted || page.isClosed() || Date.now() >= end) break;
          await storeSession(
            probe.context(),
            origin,
            replace,
            check.start.includes("?") ? undefined : check,
            signal,
          );
          notify(
            "Verified and saved locally. You can now scan with --auth.",
            "verified",
          );
          return;
        }
        notify(
          "Protected content is not ready. Finish sign-in or check the account. Retrying automatically.",
          "waiting",
        );
      } finally {
        await probe.close();
      }
    }
    throw Error(
      page.isClosed()
        ? "Cancelled. Session not saved."
        : "Verification timed out. Check --verify and --ready. Session not saved.",
    );
  } finally {
    page.off("response", submitted);
  }
}

export async function withLoginWindow(
  config: ProjectConfig,
  start: string,
  check: LoginCheck | undefined,
  signal: AbortSignal | undefined,
  visit: (page: Page, verifier?: Browser) => Promise<void>,
) {
  const { origin } = await verifyProject({
    ...config,
    storageState: undefined,
  });
  signal?.throwIfAborted();
  // Keep guest and verification pages out of the user's sign-in window.
  const verifier = check ? await chromium.launch() : undefined;
  let browser: Browser | undefined;
  const close = () => Promise.all([browser?.close(), verifier?.close()]);
  const cancel = () => {
    void close().catch(() => {});
  };
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    signal?.throwIfAborted();
    if (check && verifier) {
      await checkAnonymous(verifier, config, check);
    }
    signal?.throwIfAborted();
    browser = await chromium.launch({ headless: false });
    signal?.throwIfAborted();
    const page = await createLoginPage(browser, config);
    const response = await page
      .goto(origin + start, { waitUntil: "domcontentloaded", timeout: 30000 })
      .catch(() => {
        throw Error(
          navigationHint(page) ??
            "Open a direct sign-in path and check the development server.",
        );
      });
    if (!response?.ok()) throw Error("Sign-in page did not load successfully.");
    signal?.throwIfAborted();
    await visit(page, verifier);
  } finally {
    signal?.removeEventListener("abort", cancel);
    await close();
  }
}
