import { createRequire } from "node:module";
import { chromium, firefox, webkit, type LaunchOptions } from "playwright";
import type { BrowserName } from "@frontend-chaos/core";

const engines = { chromium, firefox, webkit };
export function parseBrowser(name = "chromium"): BrowserName {
  if (!Object.hasOwn(engines, name))
    throw Error("Expected --browser=chromium, firefox or webkit. Got " + name);
  return name as BrowserName;
}
// Each Playwright version needs its own browser build, so name the version.
export function installBrowser(name: BrowserName = "chromium") {
  const { version } = createRequire(import.meta.url)(
    "playwright/package.json",
  ) as { version: string };
  return "npx playwright@" + version + " install " + name;
}
export async function launchBrowser(
  options?: LaunchOptions,
  name: BrowserName = "chromium",
) {
  try {
    return await engines[name].launch(options);
  } catch (error) {
    if (
      !(error instanceof Error) ||
      !/executable doesn't exist/i.test(error.message)
    )
      throw error;
    throw Error(
      "The test browser is not installed. Install it once, then try again:\n\n  " +
        installBrowser(name),
    );
  }
}
