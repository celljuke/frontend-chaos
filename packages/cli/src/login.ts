import { createInterface } from "node:readline/promises";
import { path } from "@frontend-chaos/core";
import {
  type ProjectConfig,
  verifyProject,
  prepareLogin,
  loginCheck,
  verifyLogin,
  withLoginWindow,
  storeSession,
} from "@frontend-chaos/reporter";
export {
  logout,
  checkAnonymous,
  verifyLogin,
  loginCheck,
  storeSession,
} from "@frontend-chaos/reporter";
export async function login(
  config: ProjectConfig,
  start: string,
  replace: boolean,
  ready?: string,
  target?: string,
  manual = false,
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
  prepareLogin(replace);
  const check = loginCheck(origin, start, target, ready, manual);
  console.log(
    "Opening " +
      origin +
      " in a temporary browser. Use a disposable account. Only same-origin GET, HEAD and POST are allowed.",
  );
  return withLoginWindow(
    config,
    start,
    check,
    undefined,
    async (page, verifier) => {
      if (check && verifier)
        return verifyLogin(
          verifier,
          page,
          config,
          check,
          replace,
          undefined,
          (message) => console.log(message),
        );
      console.log(
        "For automatic verification next time add --verify=/protected-path --ready=SELECTOR.",
      );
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
    },
  );
}
