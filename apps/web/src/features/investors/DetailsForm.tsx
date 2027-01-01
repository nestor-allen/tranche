import { type FormEvent, useState } from 'react';
import { Button, ErrorNote, TextField } from '../../components/ui.tsx';
import { type ApiError, type Details, type DetailsInput, type Investor, fieldError } from '../../lib/trpc.ts';

const TEXTS = { familyName: '', givenName: '', otherNames: '', street: '', municipality: '', postalCode: '', phone: '' };

/** What regulators ask about each purchaser. Filled in by the investor, or by an administrator for them. */
export function DetailsForm({ type, initial, error, busy, onSave }: {
  type: Investor['type']; initial: Details; error: ApiError; busy: boolean; onSave: (input: DetailsInput) => void;
}) {
  const [form, setForm] = useState(() => Object.fromEntries(Object.entries(TEXTS).map(([key]) => [key, initial?.[key as keyof typeof TEXTS] ?? ''])) as typeof TEXTS);
  const [flags, setFlags] = useState({ isRegistrant: initial?.isRegistrant ?? false, isInsider: initial?.isInsider ?? false });
  const bind = (key: keyof typeof TEXTS) => ({ value: form[key], error: fieldError(error, key), onChange: (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value })) });
  const person = type === 'INDIVIDUAL';
  const submit = (event: FormEvent) => { event.preventDefault(); onSave({ ...form, ...flags }); };
  return (
    <form onSubmit={submit} className="space-y-4">
      {person && (
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="First given name" autoComplete="given-name" required {...bind('givenName')} />
          <TextField label="Family name" autoComplete="family-name" required {...bind('familyName')} />
          <TextField label="Other given names (optional)" autoComplete="additional-name" {...bind('otherNames')} />
        </div>
      )}
      <TextField label={person ? 'Home street address' : 'Street address'} autoComplete="street-address" required {...bind('street')} />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="City or town" autoComplete="address-level2" required {...bind('municipality')} />
        <TextField label="Postal code" autoComplete="postal-code" required {...bind('postalCode')} />
        <TextField label="Phone" type="tel" autoComplete="tel" required {...bind('phone')} />
      </div>
      <div className="space-y-2 text-sm">
        {([['isRegistrant', 'Registered with a Canadian securities regulator, for example as a dealer or adviser'], ['isInsider', 'An insider of a partnership in this syndicate, for example a director or major holder']] as const).map(([key, label]) => (
          <label key={key} className="flex cursor-pointer gap-3"><input type="checkbox" checked={flags[key]} onChange={(e) => setFlags((f) => ({ ...f, [key]: e.target.checked }))} className="mt-0.5 accent-brand" />{label}</label>
        ))}
      </div>
      <ErrorNote error={error} />
      <Button type="submit" variant="primary" busy={busy}>Save details</Button>
    </form>
  );
}
