import { chromium } from "playwright";
import { expect, test } from "vitest";
import { bugs, serve } from "../../benchmark/fresh.mjs";

test("every new benchmark page has its bug, and only that one", async (t) => {
  const { open, close } = await serve();
  const browser = await chromium.launch();
  t.onTestFinished(async () => {
    await browser.close();
    close();
  });
  const wrong = [];
  const queue = bugs.flatMap((bug) => [
    { bug, fixed: false },
    { bug, fixed: true },
  ]);
  const work = async () => {
    for (let job; (job = queue.shift());) {
      const page = await browser.newPage();
      page.setDefaultTimeout(5000);
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(open(job.bug, job.fixed));
      await page.waitForLoadState("networkidle");
      const works = await job.bug.works(page).catch((e) => e.message);
      const name = job.bug.id + (job.fixed ? " fixed" : " broken");
      if (job.fixed ? works !== true : works === true)
        wrong.push(name + ": " + works);
      if (job.fixed && errors.length) wrong.push(name + ": " + errors[0]);
      await page.close();
    }
  };
  await Promise.all([work(), work(), work()]);
  expect(wrong).toEqual([]);
  expect(bugs).toHaveLength(24);
  expect(new Set(bugs.map((b) => b.source)).size).toBe(24);
}, 120000);
