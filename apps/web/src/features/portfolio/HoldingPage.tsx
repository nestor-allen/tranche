import { useMutation, useQuery } from '@tanstack/react-query';
import { previousQuarterEnd, quarterLabel } from '@tranche/engine';
import { type FormEvent, useState } from 'react';
import { Link, useParams } from 'react-router';
import { Badge, Button, Card, Cell, ErrorNote, Facts, Modal, PageHeader, Pending, Row, SelectField, StatusBadge, Table, TextField } from '../../components/ui.tsx';
import { BASIS, cad, cleanMoney, day, percent, runway, times, toFraction, toPercentInput, today } from '../../lib/format.ts';
import { type Holding, fieldError, trpc } from '../../lib/trpc.ts';

export function HoldingPage() {
  const { id = '' } = useParams();
  const portfolio = useQuery(trpc.reporting.portfolio.queryOptions());
  const history = useQuery(trpc.reporting.history.queryOptions({ id }));
  const [adding, setAdding] = useState<'valuation' | 'update' | null>(null);
  if (!portfolio.data || !history.data) return <Pending error={portfolio.error ?? history.error} />;
  const h = portfolio.data.holdings.find((x) => x.dealId === id);
  if (!h) return <p className="text-muted">This deal’s capital has not been invested yet, so there is nothing to report.</p>;
  const held = h.status === 'HELD';
  const close = () => setAdding(null);
  return (
    <div className="space-y-5">
      <PageHeader title={h.companyName} subtitle={<span className="flex flex-wrap items-center gap-3"><Link to={`/deals/${id}`} className="font-semibold text-brand hover:underline">{h.dealName}</Link>{!held && <StatusBadge status="EXITED" />}</span>}
        actions={held && <><Button onClick={() => setAdding('valuation')}>Add valuation</Button><Button variant="primary" onClick={() => setAdding('update')}>Add quarterly update</Button></>} />
      <Card>
        <Facts items={[
          ['Invested', `${cad(h.capital)}`], [held ? 'Value today' : 'Net proceeds', cad(h.value)], [held ? 'GP carry if sold now' : 'GP carry', cad(h.carry)], ['Gross multiple', times(h.multiple)],
          ['Invested on', day(h.deployedOn)], ...(held ? [['Ownership', h.ownershipPct ? percent(h.ownershipPct) : 'Not set'] as const] : []), ['Investors', h.investors],
        ]} />
      </Card>
      <Card title="Quarterly updates">
        {history.data.updates.length === 0 ? <p className="text-sm text-muted">No updates yet.</p> : (
          <Table columns={[{ label: 'Quarter' }, { label: 'Highlights' }, { label: 'Revenue', right: true }, { label: 'Cash', right: true }, { label: 'Monthly burn', right: true }, { label: 'Runway', right: true }, { label: 'Staff', right: true }]}>
            {history.data.updates.map((u) => (
              <Row key={u.id}>
                <Cell wide><span className="font-semibold whitespace-nowrap">{quarterLabel(u.periodEnd)}</span>{u.replaced && <span className="block"><Badge tone="neutral">Corrected since</Badge></span>}</Cell>
                <Cell wide><p className="max-w-md whitespace-pre-line">{u.highlights}</p></Cell>
                <Cell label="Revenue" right>{cad(u.revenue)}</Cell><Cell label="Cash" right>{cad(u.cash)}</Cell><Cell label="Monthly burn" right>{cad(u.monthlyBurn)}</Cell>
                <Cell label="Runway" right>{runway(u.runwayMonths)}</Cell><Cell label="Staff" right>{u.headcount ?? '—'}</Cell>
              </Row>
            ))}
          </Table>
        )}
      </Card>
      <Card title="Valuations">
        {history.data.valuations.length === 0 ? <p className="text-sm text-muted">Held at cost until you add a valuation.</p> : (
          <Table columns={[{ label: 'Date' }, { label: 'Basis and reason' }, { label: 'Company value', right: true }, { label: 'Ownership', right: true }]}>
            {history.data.valuations.map((v) => (
              <Row key={v.id}>
                <Cell wide><span className="font-semibold whitespace-nowrap">{day(v.asOf)}</span>{v.replaced && <span className="block"><Badge tone="neutral">Corrected since</Badge></span>}</Cell>
                <Cell wide>{BASIS[v.basis]}<span className="block max-w-md text-muted">{v.note}</span></Cell>
                <Cell label="Company value" right>{cad(v.companyValue)}</Cell><Cell label="Ownership" right>{percent(v.ownershipPct)}</Cell>
              </Row>
            ))}
          </Table>
        )}
      </Card>
      {adding === 'valuation' && <ValuationModal holding={h} onClose={close} />}
      {adding === 'update' && <UpdateModal holding={h} onClose={close} />}
    </div>
  );
}

const CORRECTION = 'To fix a mistake, add another entry for the same date. The old one stays on file.';

function ValuationModal({ holding: h, onClose }: { holding: Holding; onClose: () => void }) {
  const [form, setForm] = useState({ asOf: today(), companyValue: '', ownershipPct: h.ownershipPct ? toPercentInput(h.ownershipPct) : '', note: '' });
  const [basis, setBasis] = useState<keyof typeof BASIS>('PRICED_ROUND');
  const add = useMutation(trpc.reporting.addValuation.mutationOptions({ onSuccess: onClose }));
  const bind = (key: keyof typeof form) => ({ required: true, value: form[key], error: fieldError(add.error, key), onChange: (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value })) });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    add.mutate({ dealId: h.dealId, asOf: form.asOf, companyValue: cleanMoney(form.companyValue), ownershipPct: toFraction(form.ownershipPct), basis, note: form.note });
  };
  return (
    <Modal title={`Value ${h.companyName}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <TextField label="Valuation date" type="date" max={today()} {...bind('asOf')} />
        <SelectField label="Basis" value={basis} onChange={(e) => setBasis(e.target.value as keyof typeof BASIS)}>{Object.entries(BASIS).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</SelectField>
        <TextField label="Company value (CAD)" inputMode="decimal" {...bind('companyValue')} />
        <TextField label="Ownership on that date (%)" inputMode="decimal" hint="After any dilution." {...bind('ownershipPct')} />
        <TextField label="Reason" hint={`Investors do not see this. ${CORRECTION}`} {...bind('note')} />
        <ErrorNote error={add.error} />
        <Button type="submit" variant="primary" busy={add.isPending}>Add valuation</Button>
      </form>
    </Modal>
  );
}

function UpdateModal({ holding: h, onClose }: { holding: Holding; onClose: () => void }) {
  const [quarters] = useState(() => {
    const ends = [previousQuarterEnd(today())];
    while (ends.length < 8) ends.push(previousQuarterEnd(ends.at(-1)!));
    return ends.filter((end) => end >= h.deployedOn);
  });
  const [form, setForm] = useState({ periodEnd: quarters[0] ?? '', revenue: '', cash: '', monthlyBurn: '', headcount: '', highlights: '' });
  const add = useMutation(trpc.reporting.addUpdate.mutationOptions({ onSuccess: onClose }));
  const bind = (key: keyof typeof form) => ({ value: form[key], error: fieldError(add.error, key), onChange: (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value })) });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    add.mutate({
      dealId: h.dealId, periodEnd: form.periodEnd, revenue: cleanMoney(form.revenue), cash: cleanMoney(form.cash), monthlyBurn: cleanMoney(form.monthlyBurn),
      headcount: form.headcount.trim() === '' ? null : Number(form.headcount), highlights: form.highlights,
    });
  };
  if (quarters.length === 0) return <Modal title="No finished quarter yet" onClose={onClose}><p className="text-sm">You can add an update once the first quarter after the investment ends.</p></Modal>;
  return (
    <Modal title={`Update from ${h.companyName}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <SelectField label="Quarter" hint={CORRECTION} {...bind('periodEnd')}>{quarters.map((q) => <option key={q} value={q}>{quarterLabel(q)}</option>)}</SelectField>
        <TextField label="Revenue for the quarter (CAD)" inputMode="decimal" required {...bind('revenue')} />
        <TextField label="Cash at quarter end (CAD)" inputMode="decimal" required {...bind('cash')} />
        <TextField label="Average monthly burn (CAD)" inputMode="decimal" required hint="Enter 0 if the company is not burning cash." {...bind('monthlyBurn')} />
        <TextField label="Staff (optional)" type="number" min="0" step="1" {...bind('headcount')} />
        <TextField label="Highlights" required hint="Investors see this in their report." {...bind('highlights')} />
        <ErrorNote error={add.error} />
        <Button type="submit" variant="primary" busy={add.isPending}>Add update</Button>
      </form>
    </Modal>
  );
}
