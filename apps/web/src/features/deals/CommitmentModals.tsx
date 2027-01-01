import { useMutation, useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Button, ErrorNote, Modal, Pending, StatusBadge, TextField } from '../../components/ui.tsx';
import { cad, cleanMoney, moment, outstanding, today } from '../../lib/format.ts';
import { type Commitment, fieldError, trpc } from '../../lib/trpc.ts';

interface Props { commitment: Commitment; onClose: () => void }

const onSubmit = (run: () => void) => (event: FormEvent) => { event.preventDefault(); run(); };

export function AllocationModal({ commitment: c, onClose }: Props) {
  const [amount, setAmount] = useState(c.allocated ?? c.pledged);
  const save = useMutation(trpc.commitments.setAllocation.mutationOptions({ onSuccess: onClose }));
  return (
    <Modal title={`Allocation for ${c.investorName}`} onClose={onClose}>
      <form className="space-y-4" onSubmit={onSubmit(() => save.mutate({ id: c.id, amount: cleanMoney(amount) }))}>
        <TextField label="Allocated amount (CAD)" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)}
          hint={`Pledged ${cad(c.pledged)}`} error={fieldError(save.error, 'amount')} />
        <ErrorNote error={save.error} />
        <Button type="submit" variant="primary" busy={save.isPending}>Save allocation</Button>
      </form>
    </Modal>
  );
}

export function PaymentModal({ commitment: c, onClose }: Props) {
  const owed = outstanding(c.amountDue ?? '0', c.received);
  const [amount, setAmount] = useState(owed);
  const [receivedOn, setReceivedOn] = useState(today);
  const [requestId] = useState(() => crypto.randomUUID());
  const record = useMutation(trpc.commitments.recordPayment.mutationOptions({ onSuccess: onClose }));
  return (
    <Modal title={`Record payment from ${c.investorName}`} onClose={onClose}>
      <form className="space-y-4" onSubmit={onSubmit(() => record.mutate({ commitmentId: c.id, amount: cleanMoney(amount), receivedOn, requestId }))}>
        <TextField label="Amount received (CAD)" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)}
          hint={`${cad(owed)} outstanding. Anything over is recorded as a refund owed.`} error={fieldError(record.error, 'amount')} />
        <TextField label="Date received" type="date" max={today()} value={receivedOn} onChange={(e) => setReceivedOn(e.target.value)}
          error={fieldError(record.error, 'receivedOn')} />
        <ErrorNote error={record.error} />
        <Button type="submit" variant="primary" busy={record.isPending}>Record payment</Button>
      </form>
    </Modal>
  );
}

export function RefundModal({ commitment: c, onClose }: Props) {
  const [amount, setAmount] = useState(c.refundable);
  const [paidOn, setPaidOn] = useState(today);
  const [requestId] = useState(() => crypto.randomUUID());
  const refund = useMutation(trpc.commitments.refund.mutationOptions({ onSuccess: onClose }));
  return (
    <Modal title={`Refund ${c.investorName}`} onClose={onClose}>
      <form className="space-y-4" onSubmit={onSubmit(() => refund.mutate({ commitmentId: c.id, amount: cleanMoney(amount), paidOn, requestId }))}>
        <p className="text-sm">
          {c.status === 'FUNDED' ? 'They paid more than they owed.' : 'Return their deposit in full and you can then cancel the commitment.'} This records a wire you have already sent.
        </p>
        <TextField label="Amount refunded (CAD)" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)}
          hint={`Up to ${cad(c.refundable)}`} error={fieldError(refund.error, 'amount')} />
        <TextField label="Date sent" type="date" max={today()} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} error={fieldError(refund.error, 'paidOn')} />
        <ErrorNote error={refund.error} />
        <Button type="submit" variant="primary" busy={refund.isPending}>Record refund</Button>
      </form>
    </Modal>
  );
}

export function CancelModal({ commitment: c, onClose }: Props) {
  const [reason, setReason] = useState('');
  const cancel = useMutation(trpc.commitments.cancel.mutationOptions({ onSuccess: onClose }));
  return (
    <Modal title={`Cancel ${c.investorName}'s commitment`} onClose={onClose}>
      <form className="space-y-4" onSubmit={onSubmit(() => cancel.mutate({ id: c.id, reason }))}>
        <p className="text-sm">This releases {cad(c.allocated ?? c.pledged)} and cannot be undone.</p>
        <TextField label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} hint="Kept in the audit history." error={fieldError(cancel.error, 'reason')} />
        <ErrorNote error={cancel.error} />
        <Button type="submit" variant="danger" busy={cancel.isPending}>Cancel commitment</Button>
      </form>
    </Modal>
  );
}

export function HistoryModal({ commitment: c, onClose }: Props) {
  const history = useQuery(trpc.commitments.history.queryOptions({ id: c.id }));
  return (
    <Modal title={`History for ${c.investorName}`} onClose={onClose}>
      {!history.data ? <Pending error={history.error} /> : (
        <ol className="space-y-4">
          {history.data.map((e) => (
            <li key={e.id} className="flex items-start gap-3">
              <div className="w-20 shrink-0"><StatusBadge status={e.to} /></div>
              <div className="text-sm">
                <p>{e.reason}</p>
                <time dateTime={e.at} className="text-muted">{moment(e.at)}</time>
              </div>
            </li>
          ))}
        </ol>
      )}
    </Modal>
  );
}
