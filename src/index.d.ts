import type { Page } from "playwright";
import type { ZodType } from "zod";
export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
export type Profile =
  | "expand"
  | "rtl"
  | "names"
  | "images"
  | "numbers"
  | "empty"
  | "zoom"
  | "chaos";
export type Reply =
  | { kind: "pass" }
  | { kind: "json"; status?: number; body: unknown }
  | { kind: "abort"; error: "failed" | "timedout" | "internetdisconnected" };
export type Rule = {
  id: string;
  url: string;
  method?: Method;
  response: Reply;
  delayMs?: number;
  jitterMs?: number;
  failureRate?: number;
};
export type Feed = {
  url: string;
  messages: string[];
  interrupt?: boolean;
  intervalMs?: number;
};
export type Action =
  | {
      op: "upload";
      selector: string;
      name: string;
      bytes: number;
      mime?: string;
    }
  | { op: "fill"; selector: string; value: string }
  | { op: "press"; selector: string; key: string }
  | { op: "click"; selector: string }
  | { op: "wait"; selector: string; text: string }
  | { op: "stress"; selector: string; profile: Profile }
  | { op: "viewport"; width: number; height: number }
  | { op: "hold" | "release" | "cancelled"; id: string };
export type Assertion =
  | { selector: string; text: string }
  | { selector: string; maxIssues: number }
  | { url: string; method?: Method; count: number };
export type Plan = {
  streams?: Feed[];
  sockets?: Feed[];
  name: string;
  path: string;
  requests?: Rule[];
  timeoutMs?: number;
  seed?: number;
  files?: string[];
  mask?: string[];
};
export type Scenario = Plan & { steps?: Action[]; expect: Assertion };
export type Issue = {
  kind: string;
  target: string;
  pixels?: number;
  with?: string;
};
export type RequestState = {
  id: string;
  state: "waiting" | "pending" | "cancelled" | "released";
  delay: number;
  fail: boolean;
};
export type Log = { event: string; ms: number; id?: string };
export type Report = { name: string; events: string[]; timeline: Log[] } & (
  | { status: "error"; error: string; stage: string }
  | {
      status: "pass" | "fail";
      expected: string | number;
      actual: string | number;
      issues: Issue[];
      requests: RequestState[];
    }
);
export function parseScenario(input: unknown): Scenario;
export const schema: ZodType<Scenario>;
export function localOrigin(origin: string): string;
export function runScenario(
  page: Page,
  origin: string,
  input: Scenario,
): Promise<Report>;
export function startSession(
  page: Page,
  origin: string,
  input: Plan,
): Promise<{
  step(step: Action, override?: Reply): Promise<void>;
  check(expect: Assertion): Promise<Report>;
  summary(): RequestState[];
  close(): Promise<void>;
  events: string[];
  timeline: Log[];
}>;
export function decisions(
  seed: number,
  requests: Required<Rule>[],
): { delay: number; fail: boolean }[];
export function stress(root: Element | string, mode: Profile): boolean;
export function inspect(root: Element | string): Issue[];
