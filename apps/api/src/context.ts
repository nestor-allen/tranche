import type { Executor } from '@tranche/db';
import type { IsoDate } from '@tranche/engine';

export interface Ctx {
  db: Executor;
  /** Injected so tests and demo data can run at a chosen time. */
  now: () => Date;
}

const torontoFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit',
});

/** Business dates follow Eastern time, so an evening signature is not dated tomorrow. */
export function businessDate(at: Date): IsoDate {
  const part = Object.fromEntries(torontoFormat.formatToParts(at).map((p) => [p.type, p.value]));
  return `${part['year']}-${part['month']}-${part['day']}`;
}

export const inTransaction = <T>(ctx: Ctx, work: (ctx: Ctx) => Promise<T>): Promise<T> =>
  ctx.db.transaction((tx) => work({ ...ctx, db: tx }));
