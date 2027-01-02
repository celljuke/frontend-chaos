import { expect, test } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { posix } from "node:path";
import { slugger } from "../apps/docs/slug.mjs";

const pages = [
  "README.md",
  "CONTRIBUTING.md",
  "GOVERNANCE.md",
  "CHARTER.md",
  "CODE_OF_CONDUCT.md",
  "audit/README.md",
  "audit/walkthrough.md",
  ".github/starter-issues.md",
  "MAINTAINERS.md",
  "ROADMAP.md",
  "SECURITY.md",
  "apps/docs/PLAN.md",
  ...readdirSync("docs")
    .filter((name) => name.endsWith(".md"))
    .map((name) => "docs/" + name),
];
const prose = (file) =>
  readFileSync(file, "utf8").replace(/^```[\s\S]*?^```$/gm, "");
const anchors = (file) => {
  const slug = slugger();
  return [...prose(file).matchAll(/^#+ (.+)$/gm)].map((m) =>
    slug(m[1].replaceAll("`", "")),
  );
};
const links = (file) =>
  [...prose(file).matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]);
const own =
  /^https:\/\/(?:github\.com\/celljuke\/frontend-chaos\/blob|raw\.githubusercontent\.com\/celljuke\/frontend-chaos)\/main\//;

test.each(pages)("%s links to files and headings that exist", (file) => {
  const broken = links(file).filter((href) => {
    if (/^[a-z]+:/i.test(href) && !own.test(href)) return false;
    const [target, hash] = href.replace(own, "").split("#");
    const path = own.test(href)
      ? target
      : target
        ? posix.join(posix.dirname(file), target)
        : file;
    return !existsSync(path) || (hash && !anchors(path).includes(hash));
  });
  expect(broken).toEqual([]);
});

test("README links also work on the npm page", () => {
  expect(links("README.md").filter((href) => !/^https:/.test(href))).toEqual(
    [],
  );
});
