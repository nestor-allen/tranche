import { useMutation } from '@tanstack/react-query';
import { categoriesFor } from '@tranche/engine';
import { type FormEvent, useState } from 'react';
import { Button, ErrorNote, TextField } from '../../components/ui.tsx';
import { type Investor, fieldError, trpc } from '../../lib/trpc.ts';

const RISKS = [
  ['Risk of loss', 'I could lose the entire amount I invest.'],
  ['Liquidity risk', 'I may not be able to sell this investment quickly, or at all.'],
  ['Lack of information', 'I may receive little or no information about the investment.'],
  ['Lack of advice', 'I will not receive advice on whether it suits me unless a registered salesperson gives it.'],
] as const;

export function CertificationForm({ investor, onDone }: { investor: Investor; onDone?: () => void }) {
  const categories = categoriesFor(investor.type);
  const [code, setCode] = useState('');
  const [accepted, setAccepted] = useState<readonly string[]>([]);
  const [signedName, setSignedName] = useState('');
  const certify = useMutation(trpc.investors.certify.mutationOptions(onDone ? { onSuccess: onDone } : {}));
  const needsRiskAck = categories.find((c) => c.code === code)?.requiresRiskAck ?? false;

  function submit(event: FormEvent) {
    event.preventDefault();
    certify.mutate({ investorId: investor.id, category: code, riskAckSigned: needsRiskAck && accepted.length === RISKS.length, signedName });
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <fieldset>
        <legend className="mb-2 text-sm font-semibold">Which of these describes {investor.type === 'INDIVIDUAL' ? 'you' : investor.legalName}?</legend>
        <div className="space-y-2">
          {categories.map((c) => (
            <label key={c.code} className="flex cursor-pointer gap-3 rounded-md border border-line p-3 text-sm has-checked:border-brand has-checked:bg-brand-wash">
              <input type="radio" name="category" required checked={code === c.code} onChange={() => setCode(c.code)} className="mt-0.5 accent-brand" />
              <span><span className="font-semibold">({c.code})</span> {c.summary}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {needsRiskAck && (
        <fieldset className="rounded-md bg-warn-wash p-4">
          <legend className="float-left mb-2 w-full text-sm font-semibold">Form 45-106F9: risk acknowledgement</legend>
          <div className="clear-both space-y-2">
            {RISKS.map(([name, text]) => (
              <label key={name} className="flex cursor-pointer gap-3 text-sm">
                <input type="checkbox" required checked={accepted.includes(name)} className="mt-0.5 accent-brand"
                  onChange={(e) => setAccepted((all) => (e.target.checked ? [...all, name] : all.filter((n) => n !== name)))} />
                <span><span className="font-semibold">{name}.</span> {text}</span>
              </label>
            ))}
          </div>
          <p className="mt-3 text-xs text-muted">A summary for this demo, not the official form.</p>
        </fieldset>
      )}
      <TextField label="Type your full name to sign" required value={signedName} onChange={(e) => setSignedName(e.target.value)}
        error={fieldError(certify.error, 'signedName')} hint="Valid for one year from today." />
      <ErrorNote error={certify.error} />
      <Button type="submit" variant="primary" busy={certify.isPending}>Certify</Button>
    </form>
  );
}
