import { TRPCError } from '@trpc/server';

/** Fixed-window counter held in memory, which is enough for a single server process. */
export class RateLimit {
  readonly #hits = new Map<string, { count: number; resetsAt: number }>();
  readonly #max: number;
  readonly #windowMs: number;

  constructor(max: number, windowMs: number) {
    this.#max = max;
    this.#windowMs = windowMs;
  }

  /** Counts an attempt before any work is done, so parallel attempts cannot slip past. */
  hit(key: string, now: number): void {
    if (this.#hits.size > 10_000) for (const [k, entry] of this.#hits) if (entry.resetsAt <= now) this.#hits.delete(k);
    const entry = this.#hits.get(key);
    if (!entry || entry.resetsAt <= now) {
      this.#hits.set(key, { count: 1, resetsAt: now + this.#windowMs });
      return;
    }
    if (++entry.count > this.#max) throw new TRPCError({ code: 'TOO_MANY_REQUESTS', message: 'Too many attempts. Try again in 15 minutes.' });
  }

  clear(key: string): void {
    this.#hits.delete(key);
  }
}
