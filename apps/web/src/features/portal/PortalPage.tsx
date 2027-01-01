import { useMutation, useQuery } from '@tanstack/react-query';
import type { AppRouter } from '@tranche/api';
import type { inferRouterOutputs } from '@trpc/server';
import { type FormEvent, type ReactNode, useState } from 'react';
import { Badge, Button, Card, ErrorNote, Facts, Modal, PageHeader, Pending, StatusBadge, TextField } from '../../components/ui.tsx';
import { cad, cleanMoney, day, outstanding } from '../../lib/format.ts';
import { type Commitment, type Investor, type OpenDealTerms, trpc } from '../../lib/trpc.ts';
import { termFacts } from '../deals/terms.ts';
import { DetailsForm } from '../investors/DetailsForm.tsx';
import { Reports } from './Reports.tsx';
import { CertificationForm } from './CertificationForm.tsx';

export function PortalPage() {
  const investor = useQuery(trpc.portal.me.queryOptions());
  const commitments = useQuery(trpc.portal.commitments.queryOptions());
  const deals = useQuery(trpc.portal.openDeals.queryOptions());
  const payouts = useQuery(trpc.portal.payouts.queryOptions());
  if (!investor.data || !commitments.data || !deals.data) {
    return <Pending error={investor.error ?? commitments.error ?? deals.error} />;
  }
  const live = new Set(commitments.data.filter((c) => c.status !== 'CANCELLED').map((c) => c.dealId));
  const available = deals.data.filter((d) => !live.has(d.id));
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHeader title={investor.data.legalName} subtitle={investor.data.email} />
      <Onboarding investor={investor.data} />
      <Reports />
      <Card title="Your subscriptions">
        {commitments.data.length === 0 ? <p className="text-sm text-muted">Nothing yet. Pledge to an open deal below.</p> : (
          <ul className="divide-y divide-line">
            {commitments.data.map((c) => <Subscription key={c.id} commitment={c} investor={investor.data} payout={payouts.data?.find((p) => p.commitmentId === c.id)} />)}
          </ul>
        )}
      </Card>
      <Card title="Open deals">
        {available.length === 0 ? <p className="text-sm text-muted">No other deals are open right now.</p> : (
          <ul className="divide-y divide-line">
            {available.map((d) => <OpenDeal key={d.id} deal={d} />)}
          </ul>
        )}
      </Card>
    </div>
  );
}

function Step({ title, badge, children }: { title: string; badge: ReactNode; children?: ReactNode }) {
  return (
    <li className="py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">{title}</h3>{badge}</div>
      {children && <div className="mt-2 text-sm">{children}</div>}
    </li>
  );
}

function Onboarding({ investor }: { investor: Investor }) {
  const submitKyc = useMutation(trpc.portal.submitKyc.mutationOptions());
  const details = useQuery(trpc.portal.details.queryOptions());
  const saveDetails = useMutation(trpc.portal.saveDetails.mutationOptions({ onSuccess: () => setEditing(false) }));
  const [editing, setEditing] = useState(false);
  const [renewing, setRenewing] = useState(false);
  const { kycStatus, certification } = investor;
  const certified = certification && !certification.expired;
  return (
    <Card title={investor.canSign ? 'You are ready to invest' : 'Before you can sign'}>
      <ol className="divide-y divide-line">
        <Step title="Identity check" badge={<StatusBadge status={kycStatus} />}>
          {(kycStatus === 'NOT_STARTED' || kycStatus === 'REJECTED') && (
            <div className="space-y-3">
              <p className="text-muted">{kycStatus === 'REJECTED' ? 'The last check was not accepted. You can submit again.' : 'Simulated in this demo. No documents are collected.'}</p>
              <ErrorNote error={submitKyc.error} />
              <Button small variant="primary" busy={submitKyc.isPending} onClick={() => submitKyc.mutate()}>Submit for verification</Button>
            </div>
          )}
          {kycStatus === 'PENDING' && <p className="text-muted">The syndicate is reviewing this.</p>}
        </Step>
        <Step title="Accredited investor certification" badge={
          certified ? <Badge tone="progress">Certified</Badge> : certification ? <Badge tone="danger">Expired</Badge> : <Badge tone="neutral">Not started</Badge>
        }>
          {certification && (
            <p className="text-muted">
              NI 45-106 category ({certification.category}), signed by {certification.signedName} on {day(certification.certifiedOn)}. {certification.expired ? 'Expired' : 'Valid to'} {day(certification.expiresOn)}.
            </p>
          )}
          {certified && !renewing && <Button variant="quiet" className="mt-2" onClick={() => setRenewing(true)}>Certify again</Button>}
          {(!certified || renewing) && <div className="mt-4"><CertificationForm investor={investor} onDone={() => setRenewing(false)} /></div>}
        </Step>
        {details.data !== undefined && (
          <Step title="Contact details" badge={details.data ? <Badge tone="progress">On file</Badge> : <Badge tone="warn">Needed</Badge>}>
            <p className="text-muted">{details.data ? `${details.data.street}, ${details.data.municipality} ${details.data.postalCode}. ${details.data.phone}` : 'Securities regulators require these for every purchase. You can sign without them, but the syndicate cannot file its report.'}</p>
            {editing
              ? <div className="mt-4"><DetailsForm type={investor.type} initial={details.data} error={saveDetails.error} busy={saveDetails.isPending} onSave={(input) => saveDetails.mutate(input)} /></div>
              : <Button variant={details.data ? 'quiet' : 'primary'} small className="mt-2" onClick={() => setEditing(true)}>{details.data ? 'Change' : 'Add details'}</Button>}
          </Step>
        )}
      </ol>
    </Card>
  );
}

type Payout = inferRouterOutputs<AppRouter>['portal']['payouts'][number];

function Subscription({ commitment: c, investor, payout }: { commitment: Commitment; investor: Investor; payout: Payout | undefined }) {
  const [signing, setSigning] = useState(false);
  const allocated = c.allocated !== null && c.allocated !== '0.00';
  return (
    <li className="py-4 first:pt-0 last:pb-0">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">{c.dealName}</h3><StatusBadge status={c.status} /></div>
      <Facts items={[
        ['Pledged', cad(c.pledged)],
        ...(c.allocated ? [['Allocated', cad(c.allocated)] as const] : []),
        ...(c.fee && allocated ? [['Fee', cad(c.fee)] as const] : []),
        ...(c.amountDue && allocated ? [['Total due', cad(c.amountDue)] as const] : []),
      ]} />
      {c.status === 'PLEDGED' && (
        <div className="mt-4 text-sm">
          {c.allocated === null ? <p className="text-muted">Waiting for the syndicate to confirm your allocation.</p>
            : !allocated ? <p className="text-muted">The syndicate could not offer you an allocation.</p>
            : investor.canSign ? <Button variant="primary" onClick={() => setSigning(true)}>Review and sign</Button>
            : <p className="text-warn">Your allocation is confirmed. Finish the steps above to sign.</p>}
        </div>
      )}
      {c.status === 'SIGNED' && c.amountDue && (
        <div className="mt-4 rounded-md bg-brand-wash p-4 text-sm">
          <p>Send <strong className="tabular-nums">{cad(outstanding(c.amountDue, c.received))}</strong> by wire or EFT{c.received !== '0.00' && <> ({cad(c.received)} received so far)</>}.</p>
          <p className="mt-1">Put <strong className="select-all">{c.paymentReference}</strong> in the memo so we can match your payment.</p>
        </div>
      )}
      {c.status === 'FUNDED' && c.fundedOn && <p className="mt-3 text-sm text-muted">Funded {day(c.fundedOn)}</p>}
      {payout && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md bg-brand-wash p-4 text-sm">
          <p>
            Exited {day(payout.eventDate)}. Your payout is <strong className="tabular-nums">{cad(payout.total)}</strong>
            {payout.paidOn ? `, paid ${day(payout.paidOn)}.` : ', not sent yet.'}
          </p>
          <a href={`/files/t5013/${payout.distributionId}/${c.id}`} download className="font-semibold text-brand underline">{payout.taxYear} T5013 summary (PDF)</a>
        </div>
      )}
      {signing && <SignModal commitment={c} onClose={() => setSigning(false)} />}
    </li>
  );
}

function SignModal({ commitment: c, onClose }: { commitment: Commitment; onClose: () => void }) {
  const [name, setName] = useState('');
  const sign = useMutation(trpc.portal.sign.mutationOptions({ onSuccess: onClose }));
  const submit = (event: FormEvent) => { event.preventDefault(); sign.mutate({ id: c.id, signedName: name }); };
  return (
    <Modal title={`Subscribe to ${c.dealName}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <dl className="space-y-2 tabular-nums">
          <div className="flex justify-between"><dt>Investment</dt><dd>{cad(c.allocated!)}</dd></div>
          <div className="flex justify-between"><dt>Fee</dt><dd>{cad(c.fee!)}</dd></div>
          <div className="flex justify-between border-t border-line pt-2 font-semibold"><dt>Total to send</dt><dd>{cad(c.amountDue!)}</dd></div>
        </dl>
        <TextField label="Type your full name to sign" required value={name} onChange={(e) => setName(e.target.value)} hint="Mock signature. Not a legal agreement." />
        <ErrorNote error={sign.error} />
        <Button type="submit" variant="primary" busy={sign.isPending}>Sign subscription</Button>
      </form>
    </Modal>
  );
}

function OpenDeal({ deal }: { deal: OpenDealTerms }) {
  const [amount, setAmount] = useState('');
  const pledge = useMutation(trpc.portal.pledge.mutationOptions());
  const submit = (event: FormEvent) => { event.preventDefault(); pledge.mutate({ dealId: deal.id, amount: cleanMoney(amount) }); };
  return (
    <li className="space-y-4 py-5 first:pt-0 last:pb-0">
      <div><h3 className="font-semibold">{deal.name}</h3><p className="text-sm text-muted">{deal.companyName} is raising {cad(deal.targetAmount)}</p></div>
      <Facts items={termFacts(deal)} />
      <form onSubmit={submit} className="flex flex-wrap items-start gap-3">
        <div className="w-56"><TextField label="Pledge amount (CAD)" inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} hint="Not binding until you sign." /></div>
        <Button type="submit" variant="primary" busy={pledge.isPending} className="sm:mt-6">Pledge</Button>
      </form>
      <ErrorNote error={pledge.error} />
    </li>
  );
}
