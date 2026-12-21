import { panel } from "./panel.js";
import { stress, inspect } from "./ui.js";
const $ = (id) => document.getElementById(id);
async function operate(action, id = null) {
  try {
    const [tab] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });
    if (
      !["localhost", "127.0.0.1", "[::1]"].includes(new URL(tab.url).hostname)
    )
      throw Error("Open a loopback development page.");
    const run = async (func, args, world = "ISOLATED") => {
      const [entry] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func,
        args,
        world,
      });
      if (!entry || entry.result == null)
        throw Error("Check the selector, queue state or local path.");
      return entry.result;
    };
    if (action === "apply" || action === "scan") {
      const selector = $("selector").value;
      if (action === "apply") await run(stress, [selector, $("profile").value]);
      const issues = await run(inspect, [selector]);
      $("result").textContent =
        issues.length +
        " possible issues\n" +
        issues
          .slice(0, 40)
          .map((i) => i.kind + " " + i.target)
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
    $("result").textContent = e.message;
  }
}
for (const b of document.querySelectorAll("button"))
  b.onclick = () => operate(b.id);
operate("list");
