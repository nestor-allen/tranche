import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { RaiseBar } from '../../components/RaiseBar.tsx';
import { Button, Card, Cell, ErrorNote, Facts, PageHeader, Pending, Row, StatusBadge, Table, buttonClass } from '../../components/ui.tsx';
import { cad, day } from '../../lib/format.ts';
import { type Commitment, type Deal, trpc } from '../../lib/trpc.ts';
import { AllocationModal, CancelModal, HistoryModal, PaymentModal } from './CommitmentModals.tsx';
import { termFacts } from './terms.ts';

const MODALS = { allocate: AllocationModal, pay: PaymentModal, cancel: CancelModal, history: HistoryModal };

export function DealPage() {
  const { id = '' } = useParams();
  const deal = useQuery(trpc.deals.get.queryOptions({ id }));
  const commitments = useQuery(trpc.commitments.byDeal.queryOptions({ id }));
  const [modal, setModal] = useState<{ kind: keyof typeof MODALS; commitment: Commitment } | null>(null);
  if (!deal.data || !commitments.data) return <Pending error={deal.error ?? commitments.error} />;
  const ActiveModal = modal && MODALS[modal.kind];

  return (
    <div className="space-y-5">
      <DealHeader deal={deal.data} />
      <Card>
        <RaiseBar deal={deal.data} legend />
        <div className="mt-5 border-t border-line pt-5"><Facts items={termFacts(deal.data)} /></div>
      </Card>
      <Commitments deal={deal.data} rows={commitments.data} onAction={(kind, commitment) => setModal({ kind, commitment })} />
      {ActiveModal && <ActiveModal commitment={modal.commitment} onClose={() => setModal(null)} />}
    </div>
  );
}

function DealHeader({ deal }: { deal: Deal }) {
  const open = useMutation(trpc.deals.open.mutationOptions());
  const close = useMutation(trpc.deals.close.mutationOptions());
  const cancel = useMutation(trpc.deals.cancel.mutationOptions());
  const empty = deal.totals.investors === 0;
  return (
    <>
      <PageHeader
        title={deal.name}
        subtitle={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {deal.companyName} <StatusBadge status={deal.status} />
            {deal.closingDate && <span className="text-sm">Closed {day(deal.closingDate)}</span>}
          </span>
        }
        actions={<>
          {deal.status === 'DRAFT' && <>
            <Link to={`/deals/${deal.id}/edit`} className={buttonClass()}>Edit terms</Link>
            <Button variant="primary" busy={open.isPending} onClick={() => open.mutate({ id: deal.id })}>Open to investors</Button>
          </>}
          {(deal.status === 'DRAFT' || deal.status === 'OPEN') && empty && (
            <Button busy={cancel.isPending} onClick={() => { if (confirm('Cancel this deal? This cannot be undone.')) cancel.mutate({ id: deal.id }); }}>Cancel deal</Button>
          )}
          {deal.status === 'OPEN' && !empty && (
            <Button busy={close.isPending} onClick={() => close.mutate({ id: deal.id })}>Close deal</Button>
          )}
        </>}
      />
      <ErrorNote error={open.error ?? close.error ?? cancel.error} />
    </>
  );
}

function Commitments({ deal, rows, onAction }: { deal: Deal; rows: Commitment[]; onAction: (kind: keyof typeof MODALS, c: Commitment) => void }) {
  const allocate = useMutation(trpc.commitments.allocateDeal.mutationOptions());
  const pledged = rows.filter((c) => c.status === 'PLEDGED').length;
  return (
    <Card title="Commitments" actions={deal.status === 'OPEN' && pledged > 0 && (
      <Button variant="primary" small busy={allocate.isPending} onClick={() => allocate.mutate({ id: deal.id })}>
        Allocate {pledged} unsigned {pledged === 1 ? 'pledge' : 'pledges'}
      </Button>
    )}>
      {deal.status === 'OPEN' && pledged > 0 && (
        <p className="mb-4 text-sm text-muted">
          Allocating accepts every unsigned pledge in full, or scales them back pro-rata if the deal is oversubscribed. It replaces any amounts you set by hand.
        </p>
      )}
      <ErrorNote error={allocate.error} />
      {rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted">
          {deal.status === 'DRAFT' ? 'Open the deal to start taking pledges.' : 'No pledges yet. Investors can pledge from the investor portal.'}
        </p>
      ) : (
        <Table columns={[
          { label: 'Investor' }, { label: 'Status' }, { label: 'Pledged', right: true }, { label: 'Allocated', right: true },
          { label: 'Due with fee', right: true }, { label: 'Received', right: true }, { label: 'Actions', right: true },
        ]}>
          {rows.map((c) => (
            <Row key={c.id}>
              <Cell wide>
                <Link to={`/invest/${c.investorId}`} className="font-semibold hover:underline">{c.investorName}</Link>
                <span className="block text-xs text-muted">{c.paymentReference}</span>
              </Cell>
              <Cell label="Status"><StatusBadge status={c.status} /></Cell>
              <Cell label="Pledged" right>{cad(c.pledged)}</Cell>
              <Cell label="Allocated" right>{c.allocated ? cad(c.allocated) : <span className="text-muted">Not set</span>}</Cell>
              <Cell label="Due with fee" right>{c.amountDue ? cad(c.amountDue) : <span className="text-muted">—</span>}</Cell>
              <Cell label="Received" right>
                {cad(c.received)}
                {c.variance && c.paymentStatus === 'UNDERPAID' && <span className="block text-xs text-warn">{cad(c.variance.slice(1))} short</span>}
                {c.variance && c.paymentStatus === 'OVERPAID' && <span className="block text-xs text-warn">{cad(c.variance)} to refund</span>}
              </Cell>
              <Cell wide>
                <div className="flex flex-wrap gap-x-4 gap-y-2 lg:justify-end">
                  {c.status === 'PLEDGED' && deal.status === 'OPEN' && <Button variant="quiet" onClick={() => onAction('allocate', c)}>Set allocation</Button>}
                  {c.status === 'SIGNED' && <Button variant="quiet" onClick={() => onAction('pay', c)}>Record payment</Button>}
                  {(c.status === 'PLEDGED' || c.status === 'SIGNED') && <Button variant="quiet" onClick={() => onAction('cancel', c)}>Cancel</Button>}
                  <Button variant="quiet" onClick={() => onAction('history', c)}>History</Button>
                </div>
              </Cell>
            </Row>
          ))}
        </Table>
      )}
    </Card>
  );
}
