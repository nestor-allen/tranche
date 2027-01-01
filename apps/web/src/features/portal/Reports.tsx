import { useQuery } from '@tanstack/react-query';
import { Card, ErrorNote, Facts, StatusBadge } from '../../components/ui.tsx';
import { BASIS, cad, day, percent1, runway, times } from '../../lib/format.ts';
import { type InvestorReport, trpc } from '../../lib/trpc.ts';

/** The latest published quarter in full, and every quarter as a PDF. Nothing shows until the first one is published. */
export function Reports() {
  const reports = useQuery(trpc.portal.reports.queryOptions());
  if (reports.error) return <ErrorNote error={reports.error} />;
  const latest = reports.data?.[0];
  if (!latest) return null;
  const { totals, positions } = latest.statement;
  return (
    <Card title={`Your portfolio, ${latest.label}`}>
      <Facts items={[
        ['Paid in, with fees', cad(totals.paidIn)], ['Paid out to you', cad(totals.distributed)], ['Value still held', cad(totals.value)],
        ['Net multiple', times(totals.multiple)], ['Net annual return', totals.irr ? percent1(totals.irr) : 'Shown after one year'],
      ]} />
      <ul className="mt-5 divide-y divide-line border-t border-line">
        {positions.map((p) => <Position key={p.dealId} position={p} />)}
      </ul>
      <p className="border-t border-line pt-4 text-sm text-muted">
        As of {day(latest.periodEnd)}. Values are what you would receive if each company were sold at its latest valuation, after the GP’s carry. Unaudited.
      </p>
      <h3 className="mt-5 mb-2 text-sm font-semibold">Quarterly reports</h3>
      <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
        {reports.data!.map((r) => (
          <li key={r.periodEnd}><a href={`/files/reports/${r.periodEnd}/${r.investorId}`} download className="font-semibold text-brand underline">{r.label} (PDF)</a></li>
        ))}
      </ul>
    </Card>
  );
}

function Position({ position: p }: { position: InvestorReport['statement']['positions'][number] }) {
  return (
    <li className="space-y-3 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">{p.companyName}</h3>{p.status === 'EXITED' && <StatusBadge status="EXITED" />}</div>
      <Facts items={[
        ['Invested', cad(p.capital)],
        p.status === 'EXITED' && p.distributed !== '0.00' ? ['Paid to you', cad(p.distributed)] : [p.status === 'EXITED' ? 'Owed to you' : 'Value', cad(p.value)],
        ['Net multiple', times(p.multiple)],
        ...(p.status === 'HELD' ? [['Valued', p.valuedOn && p.basis ? `${BASIS[p.basis]}, ${day(p.valuedOn)}` : 'At cost'] as const] : []),
      ]} />
      {p.update && (
        <div className="text-sm">
          <p className="whitespace-pre-line">{p.update.highlights}</p>
          <p className="mt-1 text-muted">Quarter to {day(p.update.periodEnd)}: revenue {cad(p.update.revenue)}, cash {cad(p.update.cash)}, {p.update.runwayMonths === null ? 'not burning cash' : `${runway(p.update.runwayMonths)} of runway`}.</p>
        </div>
      )}
    </li>
  );
}
