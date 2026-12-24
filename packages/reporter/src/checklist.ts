import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import { checklistSchema, type Checklist } from "@frontend-chaos/core";
import { checkPath } from "./check-path.js";
import { digest, json } from "./index.js";

// A subdirectory, so that "list chaos" and "suite chaos" only see scenarios.
export const checklistFile = "chaos/request/checklist.json";

// Approval covers the words. Tests can be linked to an item afterwards.
export const checklistDigest = (list: Checklist) =>
  digest({
    request: list.request,
    items: list.items.map(({ id, text }) => ({ id, text })),
  });
export const isApproved = (list: Checklist) =>
  list.approval?.digest === checklistDigest(list);
export function readChecklist(file = checklistFile) {
  checkPath(file);
  if (!existsSync(file)) return;
  if (!lstatSync(file).isFile() || lstatSync(file).size > 200000)
    throw Error("Expected a checklist file at " + file);
  return checklistSchema.parse(JSON.parse(readFileSync(file, "utf8")));
}
export function writeChecklist(list: Checklist, file = checklistFile) {
  checkPath(file);
  mkdirSync(dirname(file), { recursive: true });
  const tmp = file + ".tmp";
  checkPath(tmp);
  writeFileSync(tmp, json(checklistSchema.parse(list)));
  renameSync(tmp, file);
}
// Replacing the words drops an approval. Linking tests keeps it.
export function proposeChecklist(input: unknown, file = checklistFile) {
  const { approval: _ignored, ...next } = checklistSchema.parse(input);
  const old = readChecklist(file);
  const list: Checklist = next;
  if (old?.approval?.digest === checklistDigest(list))
    list.approval = old.approval;
  writeChecklist(list, file);
  return { file, approved: isApproved(list), list };
}
export function approveChecklist(expected: string, file = checklistFile) {
  const list = readChecklist(file);
  if (!list || checklistDigest(list) !== expected)
    throw Error("The checklist changed while you were reading it. Try again.");
  writeChecklist(
    { ...list, approval: { digest: expected, at: new Date().toISOString() } },
    file,
  );
}
export const checklistText = (list: Checklist) =>
  [
    "Request · " + list.request,
    ...list.items.map((item, i) => i + 1 + ". " + item.text),
  ].join("\n");
