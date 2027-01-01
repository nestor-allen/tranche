import { useMutation, useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Button, Card, ErrorNote, PageHeader, Pending, SelectField, TextField, buttonClass } from '../../components/ui.tsx';
import { cleanMoney, toFraction, toPercentInput } from '../../lib/format.ts';
import { type Deal, type Inputs, fieldError, trpc } from '../../lib/trpc.ts';

type DealInput = Inputs['deals']['create'];

const blank = {
  name: '', companyName: '', targetAmount: '', minCommitment: '', ownershipPct: '',
  feeType: 'PERCENT' as DealInput['fee']['type'], feeRate: '2', feeYears: '1', feeFlat: '',
  prefRate: '8', prefMethod: 'SIMPLE' as DealInput['prefMethod'], carryRate: '20', catchUpRate: '0',
};
type FormState = typeof blank;

const fromDeal = (deal: Deal): FormState => ({
  ...blank,
  name: deal.name, companyName: deal.companyName, targetAmount: deal.targetAmount, minCommitment: deal.minCommitment,
  ownershipPct: deal.ownershipPct ? toPercentInput(deal.ownershipPct) : '',
  feeType: deal.fee.type,
  ...(deal.fee.type === 'PERCENT' ? { feeRate: toPercentInput(deal.fee.rate), feeYears: String(deal.fee.years) } : {}),
  ...(deal.fee.type === 'FLAT' ? { feeFlat: deal.fee.amount } : {}),
  prefRate: toPercentInput(deal.prefRate), prefMethod: deal.prefMethod,
  carryRate: toPercentInput(deal.carryRate), catchUpRate: toPercentInput(deal.catchUpRate),
});

const toInput = (f: FormState): DealInput => ({
  name: f.name, companyName: f.companyName,
  targetAmount: cleanMoney(f.targetAmount), minCommitment: cleanMoney(f.minCommitment),
  ownershipPct: f.ownershipPct.trim() ? toFraction(f.ownershipPct) : null,
  fee: f.feeType === 'PERCENT' ? { type: 'PERCENT', rate: toFraction(f.feeRate), years: Number(f.feeYears) }
    : f.feeType === 'FLAT' ? { type: 'FLAT', amount: cleanMoney(f.feeFlat) } : { type: 'NONE' },
  prefRate: toFraction(f.prefRate), prefMethod: f.prefMethod,
  carryRate: toFraction(f.carryRate), catchUpRate: toFraction(f.catchUpRate),
});

export function DealFormPage() {
  const { id } = useParams();
  const deal = useQuery({ ...trpc.deals.get.queryOptions({ id: id ?? '' }), enabled: Boolean(id) });
  if (!id) return <DealForm />;
  return deal.data ? <DealForm deal={deal.data} /> : <Pending error={deal.error} />;
}

function DealForm({ deal }: { deal?: Deal }) {
  const navigate = useNavigate();
  const [form, setForm] = useState(() => (deal ? fromDeal(deal) : blank));
  const create = useMutation(trpc.deals.create.mutationOptions());
  const update = useMutation(trpc.deals.update.mutationOptions());
  const error = create.error ?? update.error;
  const errorFor = (field: string) => fieldError(error, deal ? `deal.${field}` : field);
  const bind = (key: keyof FormState) => ({
    value: form[key],
    onChange: (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value })),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const onSuccess = (saved: Deal) => void navigate(`/deals/${saved.id}`);
    if (deal) update.mutate({ id: deal.id, deal: toInput(form) }, { onSuccess });
    else create.mutate(toInput(form), { onSuccess });
  }

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title={deal ? `Edit ${deal.name}` : 'New deal'} subtitle="Saved as a draft. Terms lock when you open it to investors." />
      <form onSubmit={submit} className="space-y-5" noValidate>
        <Card title="The raise">
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="Deal name" placeholder="Northlight SPV LP" error={errorFor('name')} {...bind('name')} />
            <TextField label="Company" placeholder="Northlight Robotics Inc." error={errorFor('companyName')} {...bind('companyName')} />
            <TextField label="Target (CAD)" inputMode="decimal" placeholder="250,000" error={errorFor('targetAmount')} {...bind('targetAmount')} />
            <TextField label="Minimum commitment (CAD)" inputMode="decimal" placeholder="10,000" error={errorFor('minCommitment')} {...bind('minCommitment')} />
            <TextField label="Ownership (%)" inputMode="decimal" hint="Share of the company the partnership will hold. Optional." error={errorFor('ownershipPct')} {...bind('ownershipPct')} />
          </div>
        </Card>
        <Card title="Fee">
          <p className="mb-4 text-sm text-muted">Charged on top of the commitment, so the full amount gets invested.</p>
          <div className="grid gap-4 sm:grid-cols-3">
            <SelectField label="Fee type" {...bind('feeType')}>
              <option value="PERCENT">Percentage of commitment</option>
              <option value="FLAT">Flat fee per investor</option>
              <option value="NONE">No fee</option>
            </SelectField>
            {form.feeType === 'PERCENT' && <>
              <TextField label="Rate (% per year)" inputMode="decimal" error={errorFor('fee.rate')} {...bind('feeRate')} />
              <TextField label="Years prepaid" type="number" min={1} max={10} error={errorFor('fee.years')} {...bind('feeYears')} />
            </>}
            {form.feeType === 'FLAT' && <TextField label="Amount (CAD)" inputMode="decimal" error={errorFor('fee.amount')} {...bind('feeFlat')} />}
          </div>
        </Card>
        <Card title="Exit terms">
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="Preferred return (% per year)" inputMode="decimal" error={errorFor('prefRate')} {...bind('prefRate')} />
            <SelectField label="Preferred return accrual" {...bind('prefMethod')}>
              <option value="SIMPLE">Simple</option>
              <option value="COMPOUND_ANNUAL">Compounding annually</option>
            </SelectField>
            <TextField label="GP carry (%)" inputMode="decimal" error={errorFor('carryRate')} {...bind('carryRate')} />
            <TextField label="GP catch-up (%)" inputMode="decimal" hint="0 for none, otherwise higher than the carry." error={errorFor('catchUpRate')} {...bind('catchUpRate')} />
          </div>
        </Card>
        <ErrorNote error={error} />
        <div className="flex gap-3">
          <Button type="submit" variant="primary" busy={create.isPending || update.isPending}>{deal ? 'Save changes' : 'Create draft'}</Button>
          <Link to={deal ? `/deals/${deal.id}` : '/deals'} className={buttonClass()}>Back</Link>
        </div>
      </form>
    </div>
  );
}
