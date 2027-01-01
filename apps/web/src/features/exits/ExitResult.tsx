import { useMutation } from '@tanstack/react-query';
import { money, sum, toAmountString } from '@tranche/engine';
import { useState } from 'react';
import { Button, Card, Cell, ErrorNote, Facts, Modal, Row, StatusBadge, Table, TextField, buttonClass } from '../../components/ui.tsx';
import { cad, day, multiple, percent, today } from '../../lib/format.ts';
import { type Exit, trpc } from '../../lib/trpc.ts';
import { WaterfallBar } from './WaterfallBar.tsx';

type Recipient = Exit['recipients'][number];

export function ExitResult({ exit }: { exit: Exit }) {
  const [paying, setPaying] = useState(false);
  const total = (key: 'returnOfCapital' | 'preferredReturn' | 'catchUp' | 'residual' | 'carriedInterest') =>
    toAmountString(sum(exit.recipients.map((r: Recipient) => money(r[key]))));
  return (
    <>
      <Card title={`Sale of ${exit.companyName}`} actions={
        <div className="flex items-center gap-3">
          <StatusBadge status={exit.status} />
          {exit.status === 'FINAL' && <Button small variant="primary" onClick={() => setPaying(true)}>Record payouts</Button>}
        </div>
      }>
        <Facts items={[
          ['Exit date', day(exit.eventDate)], ['Sale price', cad(exit.exitValuation)], ['Ownership', percent(exit.ownershipPct)],
          ['Gross proceeds', cad(exit.grossProceeds)], ['Expenses', cad(exit.expenses)], ['Paid out', exit.paidOn ? day(exit.paidOn) : 'Not yet'],
        ]} />
        <div className="mt-6 border-t border-line pt-5">
          <WaterfallBar net={exit.netProceeds} totals={{
            returnOfCapital: total('returnOfCapital'), preferredReturn: total('preferredReturn'), gpCatchUp: total('catchUp'),
            residualLp: total('residual'), carriedInterest: total('carriedInterest'),
          }} />
        </div>
      </Card>
      <Card title={`Payouts and ${exit.taxYear} T5013 summaries`} actions={
        <a href={`/files/t5013/${exit.id}/all.csv`} download className={buttonClass('secondary', true)}>Download all (CSV)</a>
      }>
        <p className="mb-4 text-sm text-muted">Mock summaries, not CRA forms. The whole gain is a capital gain in box 151, including preferred return and carry.</p>
        <Table columns={[{ label: 'Partner' }, { label: 'Invested', right: true }, { label: 'Payout', right: true }, { label: 'Multiple', right: true }, { label: 'Box 113, capital returned', right: true }, { label: 'Box 151, capital gain', right: true }, { label: 'Tax summary', right: true }]}>
          {exit.recipients.map((r) => (
            <Row key={r.commitmentId ?? 'gp'}>
              <Cell wide><span className="font-semibold">{r.name}</span></Cell>
              <Cell label="Invested" right>{r.commitmentId ? cad(r.capital) : '—'}</Cell>
              <Cell label="Payout" right><strong>{cad(r.total)}</strong></Cell>
              <Cell label="Multiple" right>{r.commitmentId ? multiple(r.total, r.capital) : '—'}</Cell>
              <Cell label="Box 113, capital returned" right>{cad(r.t5013.box113)}</Cell>
              <Cell label="Box 151, capital gain" right>{cad(r.t5013.box151)}</Cell>
              <Cell label="Tax summary" right><a href={`/files/t5013/${exit.id}/${r.commitmentId ?? 'gp'}`} download className={buttonClass('quiet')} aria-label={`T5013 summary for ${r.name}`}>PDF</a></Cell>
            </Row>
          ))}
        </Table>
      </Card>
      {paying && <PayModal exit={exit} onClose={() => setPaying(false)} />}
    </>
  );
}

function PayModal({ exit, onClose }: { exit: Exit; onClose: () => void }) {
  const [paidOn, setPaidOn] = useState(today);
  const [requestId] = useState(() => crypto.randomUUID());
  const pay = useMutation(trpc.exits.pay.mutationOptions({ onSuccess: onClose }));
  const wires = exit.recipients.filter((r) => r.total !== '0.00').length;
  return (
    <Modal title="Record payouts" onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); pay.mutate({ distributionId: exit.id, paidOn, requestId }); }}>
        <p className="text-sm">Records {wires} {wires === 1 ? 'wire' : 'wires'} totalling <strong className="tabular-nums">{cad(exit.netProceeds)}</strong> that you have sent from the bank.</p>
        <TextField label="Date sent" type="date" min={exit.eventDate} max={today()} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
        <ErrorNote error={pay.error} />
        <Button type="submit" variant="primary" busy={pay.isPending}>Mark as paid</Button>
      </form>
    </Modal>
  );
}
