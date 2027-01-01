import { SelectField, TextField } from '../../components/ui.tsx';
import { type ApiError, type Inputs, fieldError } from '../../lib/trpc.ts';

type InvestorInput = Inputs['investors']['create'];

export const PROVINCES: Record<InvestorInput['province'], string> = {
  AB: 'Alberta', BC: 'British Columbia', MB: 'Manitoba', NB: 'New Brunswick', NL: 'Newfoundland and Labrador', NS: 'Nova Scotia',
  NT: 'Northwest Territories', NU: 'Nunavut', ON: 'Ontario', PE: 'Prince Edward Island', QC: 'Quebec', SK: 'Saskatchewan', YT: 'Yukon',
};

export const emptyInvestor: InvestorInput = { type: 'INDIVIDUAL', legalName: '', email: '', province: 'ON' };

/** The details every investor needs, whether they register or an administrator adds them. */
export function InvestorFields({ value, onChange, error }: { value: InvestorInput; onChange: (next: InvestorInput) => void; error: ApiError }) {
  const bind = (key: keyof InvestorInput) => ({
    value: value[key],
    error: fieldError(error, key),
    onChange: (e: { target: { value: string } }) => onChange({ ...value, [key]: e.target.value }),
  });
  return (
    <>
      <SelectField label="Investing as" {...bind('type')}>
        <option value="INDIVIDUAL">An individual</option>
        <option value="CORPORATION">A corporation</option>
        <option value="TRUST">A trust</option>
      </SelectField>
      <TextField label={value.type === 'INDIVIDUAL' ? 'Full legal name' : 'Legal entity name'} autoComplete={value.type === 'INDIVIDUAL' ? 'name' : 'organization'} {...bind('legalName')} />
      <TextField label="Email" type="email" autoComplete="email" {...bind('email')} />
      <SelectField label="Province or territory" {...bind('province')}>
        {Object.entries(PROVINCES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
      </SelectField>
    </>
  );
}
