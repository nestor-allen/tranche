import { describe, expect, it } from 'vitest';
import { type CommitmentAction, type CommitmentStatus, transition } from '../src/index.ts';
import { m } from './helpers.ts';

const sign = {
  type: 'SIGN', on: '2026-03-01', kycStatus: 'APPROVED', certificationExpiresOn: '2027-03-01', allocated: m('25000'),
} as const;
const fund = { type: 'FUND', amountDue: m('25500'), received: m('25500') } as const;
const cancel = { type: 'CANCEL', received: m('0') } as const;

describe('commitment state machine', () => {
  const expected: Record<CommitmentAction['type'], Partial<Record<CommitmentStatus, CommitmentStatus>>> = {
    SIGN: { PLEDGED: 'SIGNED' },
    FUND: { SIGNED: 'FUNDED' },
    CANCEL: { PLEDGED: 'CANCELLED', SIGNED: 'CANCELLED' },
  };
  for (const action of [sign, fund, cancel]) {
    for (const from of ['PLEDGED', 'SIGNED', 'FUNDED', 'CANCELLED'] as const) {
      const to = expected[action.type][from];
      it(`${action.type} from ${from} -> ${to ?? 'rejected'}`, () => {
        expect(transition(from, action)).toEqual(
          to ? { ok: true, status: to } : { ok: false, error: 'INVALID_TRANSITION' },
        );
      });
    }
  }

  it.each([
    [{ kycStatus: 'PENDING' }, 'KYC_NOT_APPROVED'],
    [{ certificationExpiresOn: null }, 'NOT_ACCREDITED'],
    [{ certificationExpiresOn: '2026-02-28' }, 'CERTIFICATION_EXPIRED'],
    [{ allocated: m('0') }, 'NOTHING_ALLOCATED'],
  ] as const)('blocks signing when %o', (override, error) => {
    expect(transition('PLEDGED', { ...sign, ...override })).toEqual({ ok: false, error });
  });
  it('allows signing on the last valid day of a certification', () => {
    expect(transition('PLEDGED', { ...sign, certificationExpiresOn: sign.on }).ok).toBe(true);
  });
  it('blocks funding when one cent short, allows overpayment', () => {
    expect(transition('SIGNED', { ...fund, received: m('25499.99') })).toEqual({ ok: false, error: 'NOT_FULLY_PAID' });
    expect(transition('SIGNED', { ...fund, received: m('25500.01') }).ok).toBe(true);
  });
  it('blocks cancelling while holding investor money', () => {
    expect(transition('SIGNED', { ...cancel, received: m('0.01') })).toEqual({ ok: false, error: 'FUNDS_MUST_BE_REFUNDED' });
  });
});
