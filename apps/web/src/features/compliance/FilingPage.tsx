import { useMutation, useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Link, useParams } from 'react-router';
import { Button, Card, Cell, ErrorNote, Facts, Modal, PageHeader, Pending, Row, SelectField, StatusBadge, Table, TextField, buttonClass } from '../../components/ui.tsx';
import { cad, cleanMoney, day, today } from '../../lib/format.ts';
import { type Filing, type Inputs, fieldError, trpc } from '../../lib/trpc.ts';
import { DetailsForm } from '../investors/DetailsForm.tsx';
import { PROVINCES } from '../investors/InvestorFields.tsx';
import { timingText } from './CompliancePage.tsx';

type Province = Inputs['compliance']['saveIssuer']['headOffice'];
const nameOf = (code: string) => PROVINCES[code as Province] ?? code;

export function FilingPage() {
  const { id = '' } = useParams();
  const filing = useQuery(trpc.compliance.filing.queryOptions({ id }));
  const [modal, setModal] = useState<'issuer' | 'file' | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  if (!filing.data) return <Pending error={filing.error} />;
  const f = filing.data;
  const { report } = f;
  const close = () => setModal(null);
  return (
    <div className="space-y-5">
      <PageHeader title="Report of exempt distribution" subtitle={<span className="flex flex-wrap items-center gap-3"><Link to={`/deals/${id}`} className="font-semibold text-brand hover:underline">{f.dealName}</Link><StatusBadge status={f.status} /><span className="text-sm">{timingText(f)}</span></span>}
        actions={<>
          <a href={`/files/compliance/${id}/schedule-1.csv`} download className={buttonClass()}>Schedule 1 (CSV)</a>
          <Button variant={f.filing ? 'secondary' : 'primary'} disabled={f.gaps.length > 0} onClick={() => setModal('file')}>{f.filing ? 'Correct filing record' : 'Record filing'}</Button>
        </>} />
      {f.gaps.length > 0 && (
        <div className="rounded-md bg-warn-wash px-4 py-3 text-sm text-warn">
          <p className="font-semibold">Before you can file</p>
          <ul>{f.gaps.map((g) => <li key={g}>{g}.</li>)}</ul>
        </div>
      )}
      {f.warnings.length > 0 && <div className="rounded-md bg-warn-wash px-4 py-3 text-sm text-warn"><p className="font-semibold">Ask your lawyer about</p><ul>{f.warnings.map((w) => <li key={w}>{w}.</li>)}</ul></div>}
      <Card title="About the distribution" actions={!f.filing && <Button small onClick={() => setModal('issuer')}>{report.headOffice ? 'Change' : 'Set home province and unit price'}</Button>}>
        <Facts items={[
          ['Distribution date', day(f.distributedOn)], ['Due', day(f.dueOn)],
          ...(f.filing ? [['Filed', day(f.filing.filedOn)] as const, ['SEDAR+ number', f.filing.reference] as const] : []),
          ['Security', 'Partnership units (LPU)'], ['Unit price', report.unitPrice ? cad(report.unitPrice) : 'Not set'], ['Units sold', report.totalUnits ?? '—'],
          ['Home province', report.headOffice ? nameOf(report.headOffice) : 'Not set'],
        ]} />
        <p className="mt-4 border-t border-line pt-4 text-sm"><strong>File in:</strong> {report.jurisdictions.map(nameOf).join(', ')}.</p>
      </Card>
      <Card title="Summary by province (Item 7f)">
        <Table columns={[{ label: 'Province' }, { label: 'Exemption' }, { label: 'Purchasers', right: true }, { label: 'Amount', right: true }]}>
          {report.lines.map((l) => (
            <Row key={l.province}><Cell wide><span className="font-semibold">{nameOf(l.province)}</span></Cell><Cell wide>{l.exemption}</Cell><Cell label="Purchasers" right>{l.purchasers}</Cell><Cell label="Amount" right>{cad(l.amount)}</Cell></Row>
          ))}
          <Row><Cell wide><strong>Total</strong></Cell><Cell wide>{null}</Cell><Cell label="Purchasers" right><strong>{report.totalPurchasers}</strong></Cell><Cell label="Amount" right><strong>{cad(report.totalAmount)}</strong></Cell></Row>
        </Table>
      </Card>
      <Card title="Purchasers (Schedule 1, confidential)">
        <Table columns={[{ label: 'Purchaser' }, { label: 'Contact' }, { label: 'Accredited under' }, { label: 'Units', right: true }, { label: 'Amount', right: true }]}>
          {report.purchasers.map((p) => (
            <Row key={p.investorId}>
              <Cell wide><span className="font-semibold">{p.name}</span></Cell>
              <Cell wide>{p.street ? <>{p.street}, {p.municipality}, {p.province} {p.postalCode}<span className="block text-muted">{p.phone}, <span className="break-all">{p.email}</span></span></>
                : <Button small onClick={() => setEditing(p.investorId)}>Add details</Button>}</Cell>
              <Cell label="Accredited under">Paragraph ({p.paragraph})</Cell>
              <Cell label="Units" right>{p.units ?? '—'}</Cell><Cell label="Amount" right>{cad(p.amount)}</Cell>
            </Row>
          ))}
        </Table>
      </Card>
      <p className="max-w-3xl text-sm text-muted">
        This covers Item 7 and Schedule 1 only. Copy the CSV into the regulators’ own Excel template, which must not be changed, and complete the other items on SEDAR+. If anyone was paid for finding investors, add them in Item 8 and Schedule 1.
        Weekends and holidays are not added to the deadline. Have a securities lawyer review each filing.
      </p>
      {modal === 'issuer' && <IssuerModal filing={f} onClose={close} />}
      {modal === 'file' && <FileModal filing={f} onClose={close} />}
      {editing && <PurchaserModal id={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function IssuerModal({ filing: f, onClose }: { filing: Filing; onClose: () => void }) {
  const [headOffice, setHeadOffice] = useState((f.report.headOffice ?? 'AB') as Province);
  const [unitPrice, setUnitPrice] = useState(f.report.unitPrice ?? '1');
  const save = useMutation(trpc.compliance.saveIssuer.mutationOptions({ onSuccess: onClose }));
  const submit = (event: FormEvent) => { event.preventDefault(); save.mutate({ dealId: f.dealId, headOffice, unitPrice: cleanMoney(unitPrice) }); };
  return (
    <Modal title="Partnership details" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <SelectField label="Home province" value={headOffice} onChange={(e) => setHeadOffice(e.target.value as Province)} hint="Where the partnership has its head office.">{Object.entries(PROVINCES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}</SelectField>
        <TextField label="Price per unit (CAD)" inputMode="decimal" required value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} hint="From the partnership agreement." error={fieldError(save.error, 'unitPrice')} />
        <ErrorNote error={save.error} />
        <Button type="submit" variant="primary" busy={save.isPending}>Save</Button>
      </form>
    </Modal>
  );
}

function FileModal({ filing: f, onClose }: { filing: Filing; onClose: () => void }) {
  const [filedOn, setFiledOn] = useState(f.filing?.filedOn ?? today());
  const [reference, setReference] = useState(f.filing?.reference ?? '');
  const record = useMutation(trpc.compliance.recordFiling.mutationOptions({ onSuccess: onClose }));
  const submit = (event: FormEvent) => { event.preventDefault(); record.mutate({ dealId: f.dealId, filedOn, reference }); };
  return (
    <Modal title={f.filing ? 'Correct filing record' : 'Record filing'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <p className="text-sm">{f.filing ? 'This corrects the date or number. The copy of the report stays as filed.' : 'Do this after you have filed on SEDAR+. Tranche does not send anything. It keeps a copy of the report as it is now.'}</p>
        <TextField label="Date filed" type="date" required min={f.distributedOn} max={today()} value={filedOn} onChange={(e) => setFiledOn(e.target.value)} />
        <TextField label="SEDAR+ submission number" required value={reference} onChange={(e) => setReference(e.target.value)} error={fieldError(record.error, 'reference')} />
        <ErrorNote error={record.error} />
        <Button type="submit" variant="primary" busy={record.isPending}>Record filing</Button>
      </form>
    </Modal>
  );
}

function PurchaserModal({ id, onClose }: { id: string; onClose: () => void }) {
  const investor = useQuery(trpc.investors.get.queryOptions({ id }));
  const save = useMutation(trpc.investors.saveDetails.mutationOptions({ onSuccess: onClose }));
  return (
    <Modal title={investor.data ? `Details for ${investor.data.legalName}` : 'Details'} onClose={onClose}>
      {investor.data ? <DetailsForm type={investor.data.type} initial={null} error={save.error} busy={save.isPending} onSave={(input) => save.mutate({ id, ...input })} /> : <Pending error={investor.error} />}
    </Modal>
  );
}
