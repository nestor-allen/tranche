import { useMutation } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Button, ErrorNote, Modal, TextField } from '../../components/ui.tsx';
import { type Investor, trpc } from '../../lib/trpc.ts';
import { InvestorFields, emptyInvestor } from './InvestorFields.tsx';

export function AddInvestorModal({ onClose }: { onClose: () => void }) {
  const [form, setForm] = useState(emptyInvestor);
  const create = useMutation(trpc.investors.create.mutationOptions({ onSuccess: onClose }));
  const submit = (event: FormEvent) => { event.preventDefault(); create.mutate(form); };
  return (
    <Modal title="Add investor" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <p className="text-sm text-muted">Then send them a sign-in link. They certify and sign for themselves.</p>
        <InvestorFields value={form} onChange={setForm} error={create.error} />
        <ErrorNote error={create.error} />
        <Button type="submit" variant="primary" busy={create.isPending}>Add investor</Button>
      </form>
    </Modal>
  );
}

export function SignInLinkModal({ investor, onClose }: { investor: Investor; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const create = useMutation(trpc.investors.createSignInLink.mutationOptions());
  const url = create.data && `${window.location.origin}/set-password#${create.data.token}`;
  return (
    <Modal title={`Sign-in link for ${investor.legalName}`} onClose={onClose}>
      <div className="space-y-4">
        <p className="text-sm">Anyone with this link can set the password for this account, so send it only to {investor.email}. It works once, within seven days, and replaces any earlier link.</p>
        {url ? (
          <>
            <TextField label="Link" readOnly value={url} onFocus={(e) => e.target.select()} hint="It is not shown again." />
            <Button variant="primary" onClick={() => void navigator.clipboard.writeText(url).then(() => setCopied(true))}>{copied ? 'Copied' : 'Copy link'}</Button>
          </>
        ) : <Button variant="primary" busy={create.isPending} onClick={() => create.mutate({ id: investor.id })}>Create link</Button>}
        <ErrorNote error={create.error} />
      </div>
    </Modal>
  );
}
