import type { InvestorType } from './accreditation.ts';
import { Decimal, type Money, ZERO, add, sub, sum } from './money.ts';

/** One partner's side of a finalized distribution. */
export interface PartnerPayout {
  /** Null for the GP. */
  commitmentId: string | null;
  /** Capital contributed, which is the partner's cost; zero for the GP. */
  capital: Money;
  returnOfCapital: Money;
  /** Everything received, return of capital included. */
  total: Money;
}

/** Boxes from the CRA T4068 guide that apply to a partnership whose only income is one share sale. */
export interface T5013Slip {
  commitmentId: string | null;
  /** 0 = limited partner, 2 = general partner. */
  box002PartnerCode: '0' | '2';
  /** Partner's share of the partnership's income or loss, in percent, to six decimals. */
  box005SharePct: string;
  /** Total capital gains (losses). */
  box030TotalCapitalGains: Money;
  /** Non-taxable amounts distributed: the return of capital. */
  box113NonTaxableDistribution: Money;
  /** The whole gain or loss, before the partner applies the inclusion rate. */
  box151CapitalGains: Money;
}

/**
 * Tax follows what the partnership earned, not the waterfall tier that paid it.
 * A share sale is a capital gain, so preferred return, residual and carry all
 * land in box 151, and any capital not returned is a capital loss.
 */
export function buildT5013Slips(partners: readonly PartnerPayout[]): T5013Slip[] {
  const gains = partners.map((p) => sub(p.total, p.capital));
  const partnershipGain = sum(gains);
  const totalCapital = sum(partners.map((p) => p.capital));
  return partners.map((p, i) => {
    const gain = gains[i]!;
    // With no gain at all, fall back to capital so the shares still add up to 100%.
    const share = partnershipGain.isZero() ? new Decimal(p.capital).div(totalCapital) : new Decimal(gain).div(partnershipGain);
    return {
      commitmentId: p.commitmentId,
      box002PartnerCode: p.commitmentId === null ? '2' : '0',
      box005SharePct: share.times(100).toFixed(6),
      box030TotalCapitalGains: gain,
      box113NonTaxableDistribution: p.returnOfCapital,
      box151CapitalGains: gain,
    };
  });
}

/** Box 004. Estates and trusts are reported with associations and partnerships. */
export const recipientTypeCode: Record<InvestorType, '1' | '3' | '4'> = { INDIVIDUAL: '1', CORPORATION: '3', TRUST: '4' };

/** Partnership gain implied by the slips; must equal net proceeds less capital. */
export const totalGain = (slips: readonly T5013Slip[]): Money => slips.reduce((acc, s) => add(acc, s.box151CapitalGains), ZERO);
