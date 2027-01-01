import { type IsoDate, daysBetween } from './dates.ts';
import type { Money } from './money.ts';

export type CommitmentStatus = 'PLEDGED' | 'SIGNED' | 'FUNDED' | 'CANCELLED';

export type CommitmentAction =
  | {
      type: 'SIGN';
      on: IsoDate;
      kycStatus: 'NOT_STARTED' | 'PENDING' | 'APPROVED' | 'REJECTED';
      /** Last valid day of the accredited investor certification; null if none on file. */
      certificationExpiresOn: IsoDate | null;
      allocated: Money;
    }
  | { type: 'FUND'; amountDue: Money; received: Money }
  | { type: 'CANCEL'; received: Money };

export type TransitionError =
  | 'INVALID_TRANSITION'
  | 'KYC_NOT_APPROVED'
  | 'NOT_ACCREDITED'
  | 'CERTIFICATION_EXPIRED'
  | 'NOTHING_ALLOCATED'
  | 'NOT_FULLY_PAID'
  | 'FUNDS_MUST_BE_REFUNDED';

export type TransitionResult =
  | { ok: true; status: CommitmentStatus }
  | { ok: false; error: TransitionError };

const ALLOWED: Record<CommitmentAction['type'], { from: readonly CommitmentStatus[]; to: CommitmentStatus }> = {
  SIGN: { from: ['PLEDGED'], to: 'SIGNED' },
  FUND: { from: ['SIGNED'], to: 'FUNDED' },
  CANCEL: { from: ['PLEDGED', 'SIGNED'], to: 'CANCELLED' },
};

function blocker(action: CommitmentAction): TransitionError | null {
  switch (action.type) {
    case 'SIGN':
      if (action.kycStatus !== 'APPROVED') return 'KYC_NOT_APPROVED';
      if (action.certificationExpiresOn === null) return 'NOT_ACCREDITED';
      if (daysBetween(action.on, action.certificationExpiresOn) < 0) return 'CERTIFICATION_EXPIRED';
      return action.allocated.lte(0) ? 'NOTHING_ALLOCATED' : null;
    case 'FUND':
      return action.received.lt(action.amountDue) ? 'NOT_FULLY_PAID' : null;
    case 'CANCEL':
      return action.received.gt(0) ? 'FUNDS_MUST_BE_REFUNDED' : null;
  }
}

/** PLEDGED -> SIGNED -> FUNDED, with CANCELLED reachable until money arrives. */
export function transition(from: CommitmentStatus, action: CommitmentAction): TransitionResult {
  const rule = ALLOWED[action.type];
  if (!rule.from.includes(from)) return { ok: false, error: 'INVALID_TRANSITION' };
  const error = blocker(action);
  return error ? { ok: false, error } : { ok: true, status: rule.to };
}
