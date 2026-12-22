import {
  existsSync,
  mkdirSync,
  writeFileSync,
  renameSync,
  unlinkSync,
  readFileSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { chromium, type BrowserContext } from "playwright";
import {
  createLoginPage,
  scopedState,
  verifyProject,
  navigationHint,
  type ProjectConfig,
} from "@frontend-chaos/reporter";
import { checkPath } from "./setup-files.js";
import { path } from "@frontend-chaos/core";

const dir = ".frontend-chaos/session";
const file = dir + "/state.json";
function prepare(replace: boolean) {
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
) {
  const state = scopedState(await context.storageState(), new URL(origin));
  prepare(replace);
  const dest = replace ? dir + "/" + randomUUID() : file;
  writeFileSync(
    dest,
    JSON.stringify({ ...state, frontendChaosOrigin: origin }),
    { flag: "wx", mode: 0o600 },
  );
  if (replace) renameSync(dest, file);
}
export function logout() {
  checkPath(file);
  if (existsSync(file)) unlinkSync(file);
  console.log("Local login state removed. Server sessions are unchanged.");
}
export async function login(
  config: ProjectConfig,
  start: string,
  replace: boolean,
  ready?: string,
) {
  if (!process.stdin.isTTY)
    throw Error(
      "Run login in your interactive terminal with a disposable test account.",
    );
  path.parse(start);
  const { origin } = await verifyProject({
    ...config,
    storageState: undefined,
  });
  prepare(replace);
  console.log(
    "Opening " +
      origin +
      " in a temporary browser. Use a disposable account. Only same-origin GET, HEAD and POST are allowed.",
  );
  const browser = await chromium.launch({ headless: false });
  try {
    const page = await createLoginPage(browser, config);
    page.on("requestfailed", (req) => {
      if (
        req.isNavigationRequest() ||
        ["fetch", "xhr"].includes(req.resourceType())
      )
        console.log(
          "Request failed. Check same-origin restrictions, local TLS and the dev server.",
        );
    });
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame())
        console.log("Page changed. Waiting for protected content.");
    });
    page.on("response", (r) => {
      if (r.request().method() === "POST")
        console.log(
          "Sign-in POST returned HTTP " +
            r.status() +
            ". Check the sign-in page for additional steps.",
        );
    });
    const response = await page
      .goto(origin + start, { waitUntil: "domcontentloaded", timeout: 30000 })
      .catch(() => {
        throw Error(
          navigationHint(page) ??
            "Open a direct sign-in path and check the development server.",
        );
      });
    if (!response?.ok()) throw Error("Sign-in page did not load successfully.");
    const rl = createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    try {
      const answer = await rl.question(
        "Sign in, navigate to the protected page, then type save here to keep the local session: ",
      );
      if (answer.trim() !== "save")
        throw Error("Cancelled. Session not saved.");
    } finally {
      rl.close();
    }
    if (page.isClosed() || new URL(page.url()).origin !== origin)
      throw Error("Return to the original app window before saving.");
    if (
      new URL(page.url()).pathname === new URL(start, origin).pathname &&
      /sign-?in|login/i.test(start)
    )
      throw Error(
        "Still on sign-in. Wait for the protected route before saving.",
      );
    if (ready)
      await page
        .locator(ready)
        .filter({ visible: true })
        .first()
        .waitFor({ state: "visible", timeout: 5000 })
        .catch(() => {
          throw Error(
            "The ready selector was not visible. Check the protected route, hydration and --ready. Session not saved.",
          );
        });
    await storeSession(page.context(), origin, replace);
    console.log(
      "Session saved locally. Run frontend-chaos scan /protected-path --auth --ready='YOUR_SELECTOR'.",
    );
  } finally {
    await browser.close();
  }
}
