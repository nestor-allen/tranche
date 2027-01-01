import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Card, Cell, PageHeader, Pending, Row, StatusBadge, Table } from '../../components/ui.tsx';
import { day } from '../../lib/format.ts';
import { type Filing, trpc } from '../../lib/trpc.ts';

const count = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;
export function timingText({ status, days }: Pick<Filing, 'status' | 'days'>): string {
  switch (status) {
    case 'DUE': return days === 0 ? 'Due today' : `${count(days)} left`;
    case 'OVERDUE': return `${count(days)} late`;
    case 'FILED': return 'On time';
    case 'FILED_LATE': return `Filed ${count(days)} late`;
  }
}

export function CompliancePage() {
  const filings = useQuery(trpc.compliance.filings.queryOptions());
  if (!filings.data) return <Pending error={filings.error} />;
  const waiting = filings.data.filter((f) => !f.filedOn).length;
  return (
    <>
      <PageHeader title="Compliance" subtitle={waiting > 0 ? `${waiting} ${waiting === 1 ? 'report' : 'reports'} to file` : 'Every report has been filed.'} />
      <Card title="Reports of exempt distribution (Form 45-106F1)">
        <p className="mb-4 max-w-2xl text-sm text-muted">Each closing has to be reported to regulators within ten days. Tranche prepares the data and tracks the deadline. You file it yourself on SEDAR+.</p>
        {filings.data.length === 0 ? <p className="text-sm text-muted">Nothing to file until a deal closes.</p> : (
          <Table columns={[{ label: 'Partnership' }, { label: 'Closed' }, { label: 'Due' }, { label: 'Status' }]}>
            {filings.data.map((f) => (
              <Row key={f.dealId}>
                <Cell wide><Link to={`/compliance/${f.dealId}`} className="font-semibold hover:underline">{f.dealName}</Link></Cell>
                <Cell label="Closed">{day(f.distributedOn)}</Cell>
                <Cell label="Due">{day(f.dueOn)}</Cell>
                <Cell label="Status"><StatusBadge status={f.status} /><span className="mt-1 block text-xs text-muted">{timingText(f)}</span></Cell>
              </Row>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
