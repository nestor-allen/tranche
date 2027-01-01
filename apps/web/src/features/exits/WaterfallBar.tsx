import { money } from '@tranche/engine';
import { useState } from 'react';
import { cad, shareOf, widthOf } from '../../lib/format.ts';

export interface TierTotals { returnOfCapital: string; preferredReturn: string; gpCatchUp: string; residualLp: string; carriedInterest: string }

const TIERS = [
  ['returnOfCapital', 'Return of capital', 'Investors', 'bg-tier-roc'],
  ['preferredReturn', 'Preferred return', 'Investors', 'bg-tier-pref'],
  ['gpCatchUp', 'GP catch-up', 'GP', 'bg-tier-catchup'],
  ['residualLp', 'Investor share of the rest', 'Investors', 'bg-tier-residual'],
  ['carriedInterest', 'Carried interest', 'GP', 'bg-tier-carry'],
] as const;

/** Where each dollar of net proceeds goes, in payout order. The list below is its legend and its table. */
export function WaterfallBar({ totals, net }: { totals: TierTotals; net: string }) {
  const [active, setActive] = useState<string | null>(null);
  const empty = money(net).isZero();
  const paid = TIERS.filter(([key]) => !money(totals[key]).isZero());
  const dim = (key: string) => (active && active !== key ? 'opacity-35' : '');
  return (
    <div onMouseLeave={() => setActive(null)}>
      <div className="flex h-8 gap-0.5 overflow-hidden rounded bg-surface" aria-hidden="true">
        {empty && <div className="w-full bg-line" />}
        {paid.map(([key, label, , color]) => (
          <div key={key} className={`min-w-0.5 ${color} ${dim(key)} transition-opacity`} style={{ width: widthOf(totals[key], net) }}
            title={`${label}: ${cad(totals[key])} (${shareOf(totals[key], net)})`} onMouseEnter={() => setActive(key)} />
        ))}
      </div>
      <table className="mt-4 w-full text-sm">
        <caption className="sr-only">Net proceeds by waterfall tier, in payout order</caption>
        <thead className="sr-only"><tr><th scope="col">Tier</th><th scope="col">Paid to</th><th scope="col">Share</th><th scope="col">Amount</th></tr></thead>
        <tbody>
          {TIERS.map(([key, label, who, color]) => (
            <tr key={key} className={`${dim(key)} transition-opacity`} onMouseEnter={() => setActive(key)}>
              <td className="py-1.5"><span className="flex items-baseline gap-2.5"><span className={`size-2.5 shrink-0 rounded-sm ${color}`} />{label}</span></td>
              <td className="py-1.5 text-muted max-sm:hidden">{who}</td>
              <td className="py-1.5 text-right text-muted tabular-nums">{shareOf(totals[key], net)}</td>
              <td className="py-1.5 pl-4 text-right font-semibold tabular-nums">{cad(totals[key])}</td>
            </tr>
          ))}
          <tr className="border-t border-line font-semibold">
            <td className="pt-2.5">Net proceeds</td><td className="max-sm:hidden" /><td />
            <td className="pt-2.5 pl-4 text-right tabular-nums">{cad(net)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
