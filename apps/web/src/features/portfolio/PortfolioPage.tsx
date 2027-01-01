import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Badge, Card, Cell, ErrorNote, Facts, PageHeader, Pending, Row, StatusBadge, Table, buttonClass } from '../../components/ui.tsx';
import { BASIS, cad, day, moment, runway, times } from '../../lib/format.ts';
import { type Holding, trpc } from '../../lib/trpc.ts';

export function PortfolioPage() {
  const portfolio = useQuery(trpc.reporting.portfolio.queryOptions());
  if (!portfolio.data) return <Pending error={portfolio.error} />;
  const { totals, holdings } = portfolio.data;
  return (
    <div className="space-y-5">
      <PageHeader title="Portfolio" subtitle="What the syndicate owns, before fees and carry." />
      {holdings.length === 0 ? <Card><p className="py-6 text-center text-sm text-muted">Companies appear here once a closed deal’s capital has been invested.</p></Card> : (
        <>
          <Card>
            <Facts items={[
              ['Companies', totals.companies], ['Invested', cad(totals.capital)], ['Value still held', cad(totals.heldValue)], ['Exit proceeds', cad(totals.proceeds)], ['Gross multiple', times(totals.multiple)],
            ]} />
          </Card>
          <Card title="Companies">
            <Table columns={[{ label: 'Company' }, { label: 'Valuation' }, { label: 'Runway' }, { label: 'Invested', right: true }, { label: 'Value', right: true }, { label: 'Multiple', right: true }]}>
              {holdings.map((h) => <HoldingRow key={h.dealId} holding={h} />)}
            </Table>
          </Card>
          <QuarterlyReports />
        </>
      )}
    </div>
  );
}

function HoldingRow({ holding: h }: { holding: Holding }) {
  return (
    <Row>
      <Cell wide><Link to={`/portfolio/${h.dealId}`} className="font-semibold hover:underline">{h.companyName}</Link><span className="block text-xs text-muted">{h.dealName}</span></Cell>
      <Cell label="Valuation">
        {h.status === 'EXITED' ? <StatusBadge status="EXITED" /> : <>{h.basis ? BASIS[h.basis] : 'At cost'}<span className="block text-xs text-muted">{day(h.valuedOn ?? h.deployedOn)}</span></>}
        {h.stale && <span className="mt-1 block"><Badge tone="warn">Over a year old</Badge></span>}
      </Cell>
      <Cell label="Runway">{h.update ? <>{runway(h.update.runwayMonths)}<span className="block text-xs text-muted">{day(h.update.periodEnd)}</span></> : <span className="text-muted">No update</span>}</Cell>
      <Cell label="Invested" right>{cad(h.capital)}</Cell>
      <Cell label="Value" right><strong>{cad(h.value)}</strong></Cell>
      <Cell label="Multiple" right>{times(h.multiple)}</Cell>
    </Row>
  );
}

function QuarterlyReports() {
  const periods = useQuery(trpc.reporting.periods.queryOptions());
  return (
    <Card title="Investor reports">
      <ErrorNote error={periods.error} />
      <ul className="divide-y divide-line">
        {periods.data?.map((p) => (
          <li key={p.periodEnd} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
            <div><span className="font-semibold">{p.label}</span><span className="block text-sm text-muted">{p.publishedAt ? `Published ${moment(p.publishedAt)}` : 'Not published. Investors cannot see it yet.'}</span></div>
            <Link to={`/portfolio/reports/${p.periodEnd}`} className={buttonClass(p.publishedAt ? 'secondary' : 'primary', true)}>{p.publishedAt ? 'View' : 'Review and publish'}</Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}
