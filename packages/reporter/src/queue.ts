import { availableParallelism } from "node:os";
import type { VerifyItem } from "./verify.js";

type Check = (to: VerifyItem[]) => Promise<void>;
// How many pages may be open at once. Leave room for the app itself.
export const atOnce = (cores = availableParallelism()) =>
  cores < 4 ? 2 : Math.min(6, Math.max(4, Math.floor(cores / 2)));

// Runs checks side by side. A check can add more while the queue is running.
export class Queue {
  private waiting: (() => Promise<unknown>)[] = [];
  private active = 0;
  private error: unknown;
  private finish?: () => void;
  constructor(private limit: number) {}
  add(run: () => Promise<unknown>) {
    this.waiting.push(run);
    if (this.finish) this.next();
  }
  group() {
    return new Group(this);
  }
  async done() {
    await new Promise<void>((resolve) => {
      this.finish = resolve;
      this.next();
    });
    this.finish = undefined;
    if (this.error) throw this.error;
  }
  private next() {
    if (this.error) this.waiting = [];
    while (this.active < this.limit && this.waiting.length) {
      this.active++;
      void this.waiting.shift()!()
        .catch((error) => (this.error ??= error))
        .finally(() => {
          this.active--;
          this.next();
        });
    }
    if (!this.active && !this.waiting.length) this.finish?.();
  }
}
// Keeps results in the order in which the checks were added.
export class Group {
  private parts: (VerifyItem[] | Group)[] = [];
  constructor(private queue: Queue) {}
  add(check: Check) {
    const to: VerifyItem[] = [];
    this.parts.push(to);
    this.queue.add(() => check(to));
  }
  group() {
    const inner = new Group(this.queue);
    this.parts.push(inner);
    return inner;
  }
  items(): VerifyItem[] {
    return this.parts.flatMap((p) => (p instanceof Group ? p.items() : p));
  }
}
