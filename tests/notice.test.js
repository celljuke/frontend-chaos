import { expect, test } from "vitest";
import {
  errorLines,
  isEmptyState,
  readNotice,
} from "../dist/packages/reporter/src/notice.js";

test.each([
  "No failed logins",
  "No failed logins in the last 24 hours",
  "No errors found",
  "No new or open errors",
  "There are no failed jobs",
  "There are no offline devices.",
  "0 failed logins",
  "Nothing failed",
  "None of the jobs failed",
  "You don't have any failed logins",
  "No problem reports yet",
  "No alerts found",
  "Nothing here yet",
  "No alerts could be found",
  "No internet-facing assets",
  "No connection errors",
])("“%s” is an empty state", (line) => {
  expect(isEmptyState(line)).toBe(true);
  expect(errorLines([line], [line])).toEqual([]);
});

test.each([
  "No data, the request failed",
  "No data: an error occurred",
  "No failed logins to show because an error occurred",
  "No results. Something went wrong.",
  "No alerts could be loaded",
  "No internet connection",
  "No connection",
  "We have no idea what went wrong",
  "Could not load failed logins",
  "Failed to load alerts",
  "10 failed requests",
  "Login failed",
  "Sorry, something went wrong",
])("“%s” is an error message", (line) => {
  expect(readNotice(line).error).toBe("strong");
  expect(errorLines([line], [line])).toEqual([line]);
});

test.each([
  "Sorry, no results found",
  "No alerts found. Try again.",
  "We couldn't find any alerts",
  "Your search did not match any alerts",
  "Network error: 0",
])("“%s” stays open", (line) => {
  expect(isEmptyState(line)).toBe(false);
  expect(errorLines([line], [line])).toEqual([]);
});

test("a retry button counts as an error state unless the page looks empty", () => {
  expect(errorLines(["Try again"], [])).toEqual(["Try again"]);
  expect(errorLines(["Try again"], ["No alerts found"])).toEqual([]);
});
