import { cad, percent } from '../../lib/format.ts';
import type { Deal, OpenDealTerms } from '../../lib/trpc.ts';

export function describeFee(fee: Deal['fee']): string {
  switch (fee.type) {
    case 'NONE': return 'None';
    case 'FLAT': return `${cad(fee.amount)} each`;
    case 'PERCENT': return fee.years === 1 ? percent(fee.rate) : `${percent(fee.rate)} × ${fee.years} years`;
  }
}

export const termFacts = (deal: OpenDealTerms): [string, string][] => [
  ['Minimum', cad(deal.minCommitment)],
  ['Fee on top', describeFee(deal.fee)],
  ['Preferred return', `${percent(deal.prefRate)} ${deal.prefMethod === 'SIMPLE' ? 'simple' : 'compounding'}`],
  ['GP carry', percent(deal.carryRate)],
  ['GP catch-up', deal.catchUpRate === '0' ? 'None' : percent(deal.catchUpRate)],
  ['Ownership', deal.ownershipPct ? percent(deal.ownershipPct) : 'To be set'],
];
