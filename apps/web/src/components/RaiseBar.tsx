import { cad, widthOf } from '../lib/format.ts';
import type { Deal } from '../lib/trpc.ts';

/** How much of the target has reached each stage. Each layer sits on top of the one before it. */
export function RaiseBar({ deal, legend = false }: { deal: Deal; legend?: boolean }) {
  const { totals, targetAmount } = deal;
  const layers = [
    ['Pledged', totals.pledged, 'bg-brand-soft'],
    ['Signed', totals.signed, 'bg-brand-mid'],
    ['Funded', totals.funded, 'bg-brand'],
  ] as const;
  return (
    <div>
      <div className="relative h-3 overflow-hidden rounded-sm bg-line" role="img"
        aria-label={`Of ${cad(targetAmount)}: ${layers.map(([name, value]) => `${cad(value)} ${name.toLowerCase()}`).join(', ')}`}>
        {layers.map(([name, value, color]) => (
          <div key={name} className={`absolute inset-y-0 left-0 ${color}`} style={{ width: widthOf(value, targetAmount) }} />
        ))}
      </div>
      {legend && (
        <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
          {[['Target', targetAmount, 'bg-line'] as const, ...layers].map(([name, value, color]) => (
            <div key={name}>
              <dt className="flex items-center gap-2 text-sm text-muted"><span className={`size-2.5 rounded-sm ${color}`} />{name}</dt>
              <dd className="text-lg font-semibold tabular-nums">{cad(value)}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
