import { useMutation } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useNavigate } from 'react-router';
import { Button, Card, ErrorNote, PageHeader, SelectField, TextField } from '../../components/ui.tsx';
import { type Inputs, fieldError, trpc } from '../../lib/trpc.ts';

type InvestorInput = Inputs['investors']['create'];

const PROVINCES: Record<InvestorInput['province'], string> = {
  AB: 'Alberta', BC: 'British Columbia', MB: 'Manitoba', NB: 'New Brunswick', NL: 'Newfoundland and Labrador', NS: 'Nova Scotia',
  NT: 'Northwest Territories', NU: 'Nunavut', ON: 'Ontario', PE: 'Prince Edward Island', QC: 'Quebec', SK: 'Saskatchewan', YT: 'Yukon',
};

export function OnboardPage() {
  const navigate = useNavigate();
  const [form, setForm] = useState<InvestorInput>({ type: 'INDIVIDUAL', legalName: '', email: '', province: 'ON' });
  const create = useMutation(trpc.investors.create.mutationOptions({ onSuccess: (i) => void navigate(`/invest/${i.id}`) }));
  const bind = (key: keyof InvestorInput) => ({
    value: form[key],
    error: fieldError(create.error, key),
    onChange: (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value })),
  });
  const submit = (event: FormEvent) => { event.preventDefault(); create.mutate(form); };
  return (
    <div className="mx-auto max-w-xl">
      <PageHeader title="Become an investor" subtitle="First your details, then an identity check and accreditation." />
      <Card>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <SelectField label="Investing as" {...bind('type')}>
            <option value="INDIVIDUAL">An individual</option>
            <option value="CORPORATION">A corporation</option>
            <option value="TRUST">A trust</option>
          </SelectField>
          <TextField label={form.type === 'INDIVIDUAL' ? 'Full legal name' : 'Legal entity name'} autoComplete={form.type === 'INDIVIDUAL' ? 'name' : 'organization'} {...bind('legalName')} />
          <TextField label="Email" type="email" autoComplete="email" {...bind('email')} />
          <SelectField label="Province or territory" {...bind('province')}>
            {Object.entries(PROVINCES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
          </SelectField>
          <ErrorNote error={create.error} />
          <Button type="submit" variant="primary" busy={create.isPending}>Continue</Button>
        </form>
      </Card>
    </div>
  );
}
