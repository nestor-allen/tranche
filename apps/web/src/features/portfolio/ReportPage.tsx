import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { Button, Card, Cell, ErrorNote, Modal, PageHeader, Pending, Row, Table } from '../../components/ui.tsx';
import { cad, moment, percent1, times } from '../../lib/format.ts';
import { trpc } from '../../lib/trpc.ts';

export function ReportPage() {
  const { periodEnd = '' } = useParams();
  const report = useQuery(trpc.reporting.report.queryOptions({ periodEnd }));
  const [confirming, setConfirming] = useState(false);
  const publish = useMutation(trpc.reporting.publish.mutationOptions({ onSuccess: () => setConfirming(false) }));
  if (!report.data) return <Pending error={report.error} />;
  const { label, publishedAt, gaps, statements } = report.data;
  return (
    <div className="space-y-5">
      <PageHeader title={`Investor reports, ${label}`} subtitle={<><Link to="/portfolio" className="font-semibold text-brand hover:underline">Portfolio</Link>, {publishedAt ? `published ${moment(publishedAt)}` : 'draft'}</>}
        actions={!publishedAt && statements.length > 0 && <Button variant="primary" onClick={() => setConfirming(true)}>Publish to investors</Button>} />
      {gaps.length > 0 && (
        <div className="rounded-md bg-warn-wash px-4 py-3 text-sm text-warn">
          <p className="font-semibold">Check before publishing</p>
          <ul>{gaps.map((g) => <li key={g}>{g}.</li>)}</ul>
        </div>
      )}
      <Card title={`${statements.length} ${statements.length === 1 ? 'investor' : 'investors'}`}>
        {statements.length === 0 ? <p className="text-sm text-muted">No investor had put money in by the end of this quarter.</p> : (
          <Table columns={[{ label: 'Investor' }, { label: 'Paid in', right: true }, { label: 'Paid out', right: true }, { label: 'Value', right: true }, { label: 'Net multiple', right: true }, { label: 'Net IRR', right: true }, { label: 'Report', right: true }]}>
            {statements.map(({ investorId, statement: { investorName, totals } }) => (
              <Row key={investorId}>
                <Cell wide><span className="font-semibold">{investorName}</span></Cell>
                <Cell label="Paid in" right>{cad(totals.paidIn)}</Cell>
                <Cell label="Paid out" right>{cad(totals.distributed)}</Cell>
                <Cell label="Value" right><strong>{cad(totals.value)}</strong></Cell>
                <Cell label="Net multiple" right>{times(totals.multiple)}</Cell>
                <Cell label="Net IRR" right>{totals.irr ? percent1(totals.irr) : <span className="text-muted">Under a year</span>}</Cell>
                <Cell label="Report" right>{publishedAt ? <a href={`/files/reports/${periodEnd}/${investorId}`} download className="font-semibold text-brand hover:underline">PDF</a> : <span className="text-muted">Draft</span>}</Cell>
              </Row>
            ))}
          </Table>
        )}
      </Card>
      <p className="text-sm text-muted">Returns are net: fees count as money paid in, and values are after the GP’s carry.</p>
      {confirming && (
        <Modal title={`Publish ${label}?`} onClose={() => setConfirming(false)}>
          <div className="space-y-4">
            <p className="text-sm">Each investor will see their own report in the portal. The figures are then fixed: later corrections only show in the next quarter.</p>
            <ErrorNote error={publish.error} />
            <Button variant="primary" busy={publish.isPending} onClick={() => publish.mutate({ periodEnd })}>Publish</Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
