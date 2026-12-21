import { panel } from "./panel.js";
import { stress, inspect, summarize } from "@frontend-chaos/ui";
const $ = (id: string) => document.querySelector<HTMLInputElement>("#" + id)!;
async function operate(action: string, id: number | null = null) {
  try {
    const [tab] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });
    if (!tab.url || tab.id === undefined) throw Error("Missing tab");
    const tabId = tab.id;
    if (
      !["localhost", "127.0.0.1", "[::1]"].includes(new URL(tab.url).hostname)
    )
      throw Error("Open a loopback development page.");
    const run = async <A extends unknown[], R>(
      func: (...args: A) => R,
      args: A,
      world: "ISOLATED" | "MAIN" = "ISOLATED",
    ): Promise<Awaited<R>> => {
      const [entry] = await chrome.scripting.executeScript({
        target: { tabId },
        func,
        args,
        world,
      });
      if (!entry || entry.result == null)
        throw Error("Check the selector, queue state or local path.");
      return entry.result as Awaited<R>;
    };
    if (action === "apply" || action === "scan") {
      const selector = $("selector").value;
      if (action === "apply") await run(stress, [selector, $("profile").value]);
      const issues = await run(inspect, [selector]);
      const { errors, warnings, groups } = summarize(issues);
      $("result").textContent =
        errors +
        " errors, " +
        warnings +
        " warnings · " +
        groups.length +
        " groups\n" +
        groups
          .slice(0, 40)
          .map(
            (g) =>
              g.severity +
              " · " +
              g.kind +
              " " +
              g.target +
              " (" +
              g.count +
              ")\n" +
              g.hint,
          )
          .join("\n");
      return;
    }
    const state = await run(panel, [action, $("path").value, id], "MAIN");
    $("result").textContent = state.active
      ? "Holding " + state.path + " · " + state.ids.length + " ready"
      : "Queue off";
    $("queue").replaceChildren();
    for (const n of state.ids) {
      const b = document.createElement("button");
      b.textContent = "Release #" + n;
      b.onclick = () => operate("one", n);
      $("queue").append(b);
    }
  } catch (e) {
    $("result").textContent = String(e);
  }
}
for (const b of document.querySelectorAll("button"))
  b.onclick = () => operate(b.id);
operate("list");
