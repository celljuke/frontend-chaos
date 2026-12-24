import { createRequire } from "node:module";
import { chromium, type LaunchOptions } from "playwright";

// Each Playwright version needs its own browser build, so name the version.
export function installBrowser() {
  const { version } = createRequire(import.meta.url)(
    "playwright/package.json",
  ) as { version: string };
  return "npx playwright@" + version + " install chromium";
}
export async function launchBrowser(options?: LaunchOptions) {
  try {
    return await chromium.launch(options);
  } catch (error) {
    if (
      !(error instanceof Error) ||
      !/executable doesn't exist/i.test(error.message)
    )
      throw error;
    throw Error(
      "The test browser is not installed. Install it once, then try again:\n\n  " +
        installBrowser(),
    );
  }
}
