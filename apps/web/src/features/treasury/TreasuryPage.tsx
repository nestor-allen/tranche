import { useMutation, useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Button, Card, Cell, ErrorNote, Facts, Modal, PageHeader, Pending, Row, SelectField, StatusBadge, Table, TextField } from '../../components/ui.tsx';
import { cad, cleanMoney, day, moment } from '../../lib/format.ts';
import { useSession } from '../../lib/session.ts';
import { type BankTransaction, type ImportSummary, fieldError, trpc } from '../../lib/trpc.ts';

const isOut = (t: BankTransaction) => t.amount.startsWith('-');
const isOpen = (t: BankTransaction) => t.status === 'NEEDS_REVIEW' || t.status === 'UNMATCHED' || t.status === 'IGNORED';

const REASONS: Record<string, string> = {
  COMMITMENT_NOT_PAYABLE: 'Names a commitment that is not signed yet, or was cancelled.',
  AMBIGUOUS_SPLIT: 'Names several commitments, but the amount does not settle them exactly.',
  NAME_AND_AMOUNT: 'No reference, but the name and the amount owed both match.',
  NAME_ONLY: 'No reference. The name matches, but the amount does not.',
  POSSIBLE_DUPLICATE: 'Same amount and dates as a payment recorded by hand.',
};
const reasonFor = (t: BankTransaction) =>
  (t.reviewReason && REASONS[t.reviewReason]) ?? (isOut(t) ? 'Money out that nobody has explained yet.' : 'Nothing here says who it is from.');

export function TreasuryPage() {
  const summary = useQuery(trpc.treasury.summary.queryOptions());
  const transactions = useQuery(trpc.treasury.transactions.queryOptions());
  if (!summary.data || !transactions.data) return <Pending error={summary.error ?? transactions.error} />;
  const s = summary.data;
  return (
    <div className="space-y-5">
      <PageHeader title="Treasury" subtitle="Import bank statements, match payments to investors, and check the books against the bank." />
      <Card title="Books and bank">
        <Facts items={[
          ['Bank balance', cad(s.bank)], ['Cash in the ledger', cad(s.ledgerCash)],
          ['Money out not booked', cad(s.unbookedOut)], ['Unexplained difference', cad(s.variance)],
          ['Unidentified deposits', cad(s.unidentified)], ['Refunds owed', cad(s.refundsOwed)],
        ]} />
      </Card>
      <ImportCard />
      <ReviewQueue rows={transactions.data.filter(isOpen)} />
      <AllTransactions rows={transactions.data} />
    </div>
  );
}

function ImportCard() {
  const fileInput = useRef<HTMLInputElement>(null);
  const imports = useQuery(trpc.treasury.imports.queryOptions());
  const upload = useMutation(trpc.treasury.importStatement.mutationOptions());
  const sample = useMutation(trpc.treasury.importSample.mutationOptions());
  const demoMode = useSession().data?.demoMode;
  const latest = imports.data?.[0];

  async function onFile(file: File | undefined) {
    if (!file) return;
    sample.reset();
    upload.mutate({ filename: file.name, csv: await file.text() });
    if (fileInput.current) fileInput.current.value = ''; // lets the same file be chosen again
  }

  return (
    <Card title="Import a statement" actions={
      <div className="flex flex-wrap gap-2">
        {demoMode && <Button small busy={sample.isPending} onClick={() => { upload.reset(); sample.mutate(); }}>Import Sample Bank CSV</Button>}
        <Button small variant="primary" busy={upload.isPending} onClick={() => fileInput.current?.click()}>Choose CSV file</Button>
      </div>
    }>
      <input ref={fileInput} type="file" accept=".csv,text/csv" className="hidden" aria-label="Bank statement CSV" onChange={(e) => void onFile(e.target.files?.[0])} />
      <p className="text-sm text-muted">
        Needs a date column and either an amount column or debit and credit columns. Rows already imported or recorded by hand are not counted twice.
        {demoMode && <>{' '}<a href="/files/sample-statement.csv" download className="font-semibold text-brand underline">Download the sample</a> to see its deliberate mistakes.</>}
      </p>
      <div className="mt-3"><ErrorNote error={upload.error ?? sample.error} /></div>
      {latest && (
        <div className="mt-4 border-t border-line pt-4">
          <p className="mb-3 text-sm"><strong>{latest.filename}</strong> <span className="text-muted">imported {moment(latest.importedAt)}</span></p>
          <Outcome summary={latest.summary} />
        </div>
      )}
    </Card>
  );
}

function Outcome({ summary: s }: { summary: ImportSummary }) {
  return (
    <>
      <Facts items={[
        ['Booked automatically', s.matched], ['Needs review', s.needsReview], ['Unidentified', s.unmatched], ['Money out', s.outgoing],
        ['Already recorded by hand', s.duplicates], ['On an earlier statement', s.alreadyImported], ['Could not be read', s.rejected.length],
      ]} />
      {s.rejected.length > 0 && (
        <ul className="mt-4 rounded-md bg-warn-wash px-4 py-3 text-sm text-warn">
          {s.rejected.map((r) => <li key={r.line}>Line {r.line} was skipped. {r.reason}.</li>)}
        </ul>
      )}
    </>
  );
}

function ReviewQueue({ rows }: { rows: BankTransaction[] }) {
  const [assigning, setAssigning] = useState<BankTransaction | null>(null);
  const duplicate = useMutation(trpc.treasury.confirmDuplicate.mutationOptions());
  const expense = useMutation(trpc.treasury.bookExpense.mutationOptions());
  const busy = duplicate.isPending || expense.isPending;
  return (
    <Card title={rows.length > 0 ? `To review (${rows.length})` : 'To review'}>
      <ErrorNote error={duplicate.error ?? expense.error} />
      {rows.length === 0 ? <p className="text-sm text-muted">Nothing is waiting. Every bank transaction is accounted for.</p> : (
        <Table columns={[{ label: 'Date' }, { label: 'Transaction' }, { label: 'Amount', right: true }, { label: 'Actions', right: true }]}>
          {rows.map((t) => (
            <Row key={t.id}>
              <Cell label="Date">{day(t.postedOn)}</Cell>
              <Cell wide><span className="font-semibold break-words">{t.description}</span><span className="block text-muted">{reasonFor(t)}</span></Cell>
              <Cell label="Amount" right>{cad(t.amount)}{t.remaining !== t.amount && <span className="block text-xs text-warn">{cad(t.remaining)} left</span>}</Cell>
              <Cell wide>
                <div className="flex flex-wrap gap-2 lg:justify-end">
                  {t.reviewReason === 'POSSIBLE_DUPLICATE' && <Button small variant="primary" disabled={busy} onClick={() => duplicate.mutate({ transactionId: t.id })}>Same payment</Button>}
                  {isOut(t) && <Button small disabled={busy} onClick={() => expense.mutate({ transactionId: t.id })}>Book as expense</Button>}
                  <Button small onClick={() => setAssigning(t)}>{isOut(t) ? 'Assign as refund' : 'Assign'}</Button>
                </div>
              </Cell>
            </Row>
          ))}
        </Table>
      )}
      {assigning && <AssignModal transaction={assigning} onClose={() => setAssigning(null)} />}
    </Card>
  );
}

function AssignModal({ transaction: t, onClose }: { transaction: BankTransaction; onClose: () => void }) {
  const options = useQuery(trpc.treasury.assignable.queryOptions());
  const left = t.remaining.replace('-', '');
  const [chosen, setChosen] = useState<string | null>(null);
  const [amount, setAmount] = useState(left);
  const assign = useMutation(trpc.treasury.assign.mutationOptions({ onSuccess: onClose }));
  if (!options.data) return <Modal title="Assign" onClose={onClose}><Pending error={options.error} /></Modal>;
  const suggested = options.data.filter((o) => t.suggestedCommitmentIds.includes(o.id));
  const others = options.data.filter((o) => !t.suggestedCommitmentIds.includes(o.id));
  const commitmentId = chosen ?? suggested[0]?.id ?? '';
  const option = (o: (typeof others)[number]) => <option key={o.id} value={o.id}>{o.investorName}, {o.dealName}</option>;
  return (
    <Modal title={`${isOut(t) ? 'Assign refund of' : 'Assign'} ${cad(left)}`} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); assign.mutate({ transactionId: t.id, commitmentId, amount: cleanMoney(amount) }); }}>
        <p className="text-sm"><strong>{t.description}</strong><span className="block text-muted">{reasonFor(t)}</span></p>
        <SelectField label="Commitment" required value={commitmentId} onChange={(e) => setChosen(e.target.value)} hint="Only signed or funded commitments can take a payment.">
          <option value="" disabled>Choose a commitment</option>
          {suggested.length > 0 && <optgroup label="Suggested">{suggested.map(option)}</optgroup>}
          <optgroup label={suggested.length > 0 ? 'Others' : 'All commitments'}>{others.map(option)}</optgroup>
        </SelectField>
        <TextField label="Amount (CAD)" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)}
          hint="Assign less to split the wire between commitments." error={fieldError(assign.error, 'amount')} />
        <ErrorNote error={assign.error} />
        <Button type="submit" variant="primary" busy={assign.isPending}>Assign</Button>
      </form>
    </Modal>
  );
}

function AllTransactions({ rows }: { rows: BankTransaction[] }) {
  return (
    <Card title="All transactions">
      {rows.length === 0 ? <p className="text-sm text-muted">No transactions yet. Import a statement or record a payment on a deal.</p> : (
        <Table columns={[{ label: 'Date' }, { label: 'Transaction' }, { label: 'Status' }, { label: 'Booked to' }, { label: 'Amount', right: true }]}>
          {rows.map((t) => (
            <Row key={t.id}>
              <Cell label="Date">{day(t.postedOn)}</Cell>
              <Cell wide><span className="break-words">{t.description}</span>{t.manual && <span className="block text-xs text-muted">Recorded by hand</span>}</Cell>
              <Cell label="Status"><StatusBadge status={t.status} /></Cell>
              <Cell label="Booked to">
                {t.matches.length === 0 ? <span className="text-muted">—</span>
                  : t.matches.map((m, i) => <span key={i} className="block">{m.investorName}<span className="block text-xs text-muted">{m.dealName}</span></span>)}
              </Cell>
              <Cell label="Amount" right>{t.status === 'DUPLICATE' ? <s className="text-muted">{cad(t.amount)}</s> : cad(t.amount)}</Cell>
            </Row>
          ))}
        </Table>
      )}
    </Card>
  );
}
